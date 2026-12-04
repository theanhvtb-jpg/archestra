import express from "express";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { StudioEvent, StudioEventInput, TeamDef } from "../shared/types.js";
import * as db from "./db.js";
import * as google from "./google.js";
import { IMAGE_DIR } from "./images.js";
import { Orchestrator, type Provider } from "./orchestrator.js";
import { availableTools } from "./tools.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const team: TeamDef = JSON.parse(readFileSync(path.join(here, "team.json"), "utf8"));
const prod = process.env.NODE_ENV === "production";
const appUrl = process.env.APP_URL ?? (prod ? "/" : "http://localhost:5173/");

// Chọn "bộ não" cho đội: STUDIO_PROVIDER=claude|gemini, hoặc tự chọn theo khóa có sẵn.
function pickProvider(): Provider {
  const hasClaude = Boolean(
    process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.STUDIO_LIVE === "1",
  );
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const wanted = process.env.STUDIO_PROVIDER?.toLowerCase();
  if (process.env.STUDIO_DEMO === "1") return "demo";
  if (wanted === "gemini") return hasGemini ? "gemini" : "demo";
  if (wanted === "claude") return hasClaude ? "claude" : "demo";
  return hasClaude ? "claude" : hasGemini ? "gemini" : "demo";
}
const provider = pickProvider();
if (provider === "demo" && process.env.STUDIO_PROVIDER && process.env.STUDIO_DEMO !== "1") {
  console.warn(`STUDIO_PROVIDER=${process.env.STUDIO_PROVIDER} nhưng thiếu khóa API tương ứng, chạy chế độ Demo.`);
}
const orchestrator = new Orchestrator(team, provider);

/** Lần chạy đang diễn ra: giữ người nghe trong bộ nhớ, sự kiện đồng thời ghi vào SQLite. */
interface LiveRun {
  id: string;
  events: StudioEvent[];
  listeners: Set<(e: StudioEvent) => void>;
}
const liveRuns = new Map<string, LiveRun>();
let activeRun: string | null = null;

const app = express();
app.use(express.json({ limit: "200kb" }));
app.use("/images", express.static(IMAGE_DIR, { maxAge: "30d", immutable: true }));

app.get("/api/config", (_req, res) => {
  res.json({
    team,
    mode: orchestrator.mode,
    provider: orchestrator.provider,
    model: orchestrator.model,
    activeRun,
    tools: availableTools(),
    google: { configured: google.googleConfigured, connected: google.driveConnected(), account: google.driveAccount() },
  });
});

// ---------- Giao việc ----------

app.post("/api/runs", (req, res) => {
  const brief = typeof req.body?.brief === "string" ? req.body.brief.trim() : "";
  if (!brief) return void res.status(400).json({ error: "Hãy nhập yêu cầu." });
  if (brief.length > 8000) return void res.status(400).json({ error: "Yêu cầu quá dài (tối đa 8000 ký tự)." });
  if (activeRun) return void res.status(409).json({ error: "Đội đang bận với yêu cầu khác.", runId: activeRun });

  const run: LiveRun = { id: randomUUID(), events: [], listeners: new Set() };
  liveRuns.set(run.id, run);
  activeRun = run.id;
  db.createRun(run.id, brief, orchestrator.mode);

  let final: string | null = null;
  let failed = false;
  const emit = (input: StudioEventInput) => {
    const event = { ...input, at: Date.now() } as StudioEvent;
    if (event.type === "run_done") final = event.final;
    if (event.type === "run_error") failed = true;
    db.appendEvent(run.id, run.events.length, event);
    run.events.push(event);
    for (const l of run.listeners) l(event);
  };

  emit({ type: "run_started", runId: run.id, brief, mode: orchestrator.mode });
  orchestrator
    .run(brief, emit)
    .catch((err) => emit({ type: "run_error", message: err instanceof Error ? err.message : String(err) }))
    .finally(() => {
      db.finishRun(run.id, failed ? "error" : "done", final);
      activeRun = null;
      // Giữ thêm một lúc cho người đang xem, sau đó đọc lại từ SQLite.
      setTimeout(() => liveRuns.delete(run.id), 60_000);
    });

  res.status(201).json({ runId: run.id });
});

// Luồng sự kiện thời gian thực (SSE). Phát lại toàn bộ sự kiện cũ rồi tiếp tục trực tiếp.
app.get("/api/runs/:id/events", (req, res) => {
  const liveRun = liveRuns.get(req.params.id);
  const stored = liveRun ? null : db.getRun(req.params.id);
  if (!liveRun && !stored) return void res.status(404).end();
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (e: StudioEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  if (!liveRun) {
    db.getEvents(req.params.id).forEach(send);
    if (stored!.status === "interrupted") {
      send({ type: "run_error", message: "Lần chạy bị gián đoạn vì server đã tắt.", at: Date.now() });
    }
    res.write("event: end\ndata: {}\n\n");
    return void res.end();
  }
  liveRun.events.forEach(send);
  liveRun.listeners.add(send);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => {
    clearInterval(ping);
    liveRun.listeners.delete(send);
  });
});

// ---------- Lịch sử ----------

app.get("/api/runs", (_req, res) => res.json(db.listRuns(100)));

app.delete("/api/runs/:id", (req, res) => {
  if (req.params.id === activeRun) return void res.status(409).json({ error: "Không xoá được lần chạy đang diễn ra." });
  db.deleteRun(req.params.id);
  res.status(204).end();
});

app.post("/api/runs/:id/drive", async (req, res) => {
  const run = db.getRun(req.params.id);
  if (!run?.final) return void res.status(404).json({ error: "Lần chạy này chưa có bản tổng hợp." });
  try {
    const base = `${req.protocol}://${req.get("host")}`;
    // Ảnh nằm trên máy bạn; đổi thành link đầy đủ để còn mở được từ Google Docs khi app đang chạy.
    const body = run.final.replace(/\]\((\/images\/[^)]+)\)/g, `](${base}$1)`);
    const title = `${team.studioName} — ${run.brief.slice(0, 80)}`;
    const file = await google.driveCreateDoc(title, `# ${run.brief}\n\n${body}`);
    if (file.webViewLink) db.setDriveLink(run.id, file.webViewLink);
    res.json({ link: file.webViewLink });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ---------- Google Drive ----------

app.get("/api/google/connect", (_req, res) => {
  if (!google.googleConfigured) return void res.status(400).send("Chưa đặt GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET.");
  res.redirect(google.authUrl());
});

app.get("/api/google/callback", async (req, res) => {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  const back = (status: string) => res.redirect(`${appUrl}?google=${encodeURIComponent(status)}`);
  if (error || !code || !state) return back(error ?? "cancelled");
  try {
    await google.handleCallback(code, state);
    back("connected");
  } catch (err) {
    console.error("Google OAuth:", err);
    back("failed");
  }
});

app.post("/api/google/disconnect", async (_req, res) => {
  await google.disconnect();
  res.status(204).end();
});

// ---------- Giao diện (production) ----------

const dist = path.join(here, "..", "dist");
if (prod && existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api|\/images).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => {
  const t = availableTools();
  console.log(
    `Agent Studio: http://localhost:${port}  (${orchestrator.provider === "demo" ? "chế độ Demo" : `${orchestrator.provider}: ${orchestrator.model}`})`,
  );
  console.log(
    `  Tìm web: bật · Tạo ảnh: ${t.generate_image ? "bật" : "tắt (thiếu GEMINI_API_KEY)"} · Google Drive: ${
      t.drive ? "đã kết nối" : google.googleConfigured ? "chưa đăng nhập" : "tắt (thiếu GOOGLE_CLIENT_ID/SECRET)"
    }`,
  );
});
