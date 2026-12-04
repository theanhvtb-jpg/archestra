import { OAuth2Client } from "google-auth-library";
import { randomBytes } from "node:crypto";
import { getSetting, setSetting } from "./db.js";

// Đăng nhập Google để agent đọc file trong Drive và tạo Google Docs mới.
//  - drive.readonly: tìm kiếm và đọc file có sẵn của bạn (không sửa, không xoá)
//  - drive.file: tạo file mới; chỉ sửa được file do chính app tạo
const SCOPES = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.file",
  "openid",
  "email",
];
const TOKEN_KEY = "google_tokens";
const MAX_READ_CHARS = 60_000;

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const port = Number(process.env.PORT ?? 8787);
const redirectUri = process.env.GOOGLE_REDIRECT_URI ?? `http://localhost:${port}/api/google/callback`;

export const googleConfigured = Boolean(clientId && clientSecret);

const pendingStates = new Map<string, number>();

function newClient(): OAuth2Client {
  const client = new OAuth2Client({ clientId, clientSecret, redirectUri });
  // Google có thể cấp access token mới; lưu lại để lần sau không phải đăng nhập lại.
  client.on("tokens", (tokens) => {
    const prev = JSON.parse(getSetting(TOKEN_KEY) ?? "{}");
    setSetting(TOKEN_KEY, JSON.stringify({ ...prev, ...tokens }));
  });
  return client;
}

function authedClient(): OAuth2Client | null {
  if (!googleConfigured) return null;
  const raw = getSetting(TOKEN_KEY);
  if (!raw) return null;
  const client = newClient();
  client.setCredentials(JSON.parse(raw));
  return client;
}

export function driveConnected(): boolean {
  return authedClient() !== null;
}

export function driveAccount(): string | null {
  return getSetting("google_email") ?? null;
}

export function authUrl(): string {
  const state = randomBytes(16).toString("hex");
  pendingStates.set(state, Date.now());
  return newClient().generateAuthUrl({ access_type: "offline", prompt: "consent", scope: SCOPES, state });
}

export async function handleCallback(code: string, state: string): Promise<void> {
  const issued = pendingStates.get(state);
  pendingStates.delete(state);
  if (!issued || Date.now() - issued > 10 * 60_000) throw new Error("Phiên đăng nhập đã hết hạn, hãy thử lại.");
  const client = newClient();
  const { tokens } = await client.getToken(code);
  setSetting(TOKEN_KEY, JSON.stringify(tokens));
  if (tokens.id_token) {
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
    const email = ticket.getPayload()?.email;
    if (email) setSetting("google_email", email);
  }
}

export async function disconnect(): Promise<void> {
  const client = authedClient();
  const token = client?.credentials.refresh_token ?? client?.credentials.access_token;
  if (client && token) await client.revokeToken(token).catch(() => {});
  setSetting(TOKEN_KEY, null);
  setSetting("google_email", null);
}

function requireClient(): OAuth2Client {
  const c = authedClient();
  if (!c) throw new Error("Chưa kết nối Google Drive.");
  return c;
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const client = requireClient();
  const { token } = await client.getAccessToken();
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Google Drive báo lỗi ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export async function driveSearch(query: string, limit = 10): Promise<DriveFile[]> {
  const escaped = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const params = new URLSearchParams({
    q: `(name contains '${escaped}' or fullText contains '${escaped}') and trashed = false`,
    pageSize: String(Math.min(Math.max(limit, 1), 25)),
    fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
    orderBy: "modifiedTime desc",
  });
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?${params}`);
  return ((await res.json()) as { files: DriveFile[] }).files;
}

const EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

export async function driveRead(fileId: string): Promise<{ name: string; text: string; truncated: boolean }> {
  const id = encodeURIComponent(fileId);
  const meta = (await (
    await driveFetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=id,name,mimeType,size`)
  ).json()) as DriveFile;
  let text: string;
  if (EXPORTS[meta.mimeType]) {
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(EXPORTS[meta.mimeType])}`,
    );
    text = await res.text();
  } else if (/^text\/|json|csv|markdown|xml/.test(meta.mimeType)) {
    text = await (await driveFetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`)).text();
  } else {
    throw new Error(`Chưa hỗ trợ đọc loại file ${meta.mimeType} (chỉ đọc được Google Docs/Sheets/Slides và file văn bản).`);
  }
  const truncated = text.length > MAX_READ_CHARS;
  return { name: meta.name, text: truncated ? text.slice(0, MAX_READ_CHARS) : text, truncated };
}

export async function driveCreateDoc(title: string, markdown: string): Promise<DriveFile> {
  const boundary = `studio${randomBytes(8).toString("hex")}`;
  const metadata = { name: title, mimeType: "application/vnd.google-apps.document" };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${markdown}\r\n--${boundary}--`;
  const res = await driveFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink",
    { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body },
  );
  return (await res.json()) as DriveFile;
}
