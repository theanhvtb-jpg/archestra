// Bản demo tĩnh: thay server bằng mô phỏng chạy ngay trong trình duyệt.
// Chỉ được nạp khi build với `npm run build:static` (VITE_STATIC_DEMO=1).
import team from "../server/team.json";
import { runDemo } from "../shared/demo";
import type { RunSummary, StudioEvent, StudioEventInput, TeamDef } from "../shared/types";

interface StoredRun {
  summary: RunSummary;
  events: StudioEvent[];
}

const KEY = "agent-studio-demo-runs";
const listeners = new Map<string, Set<(e: StudioEvent) => void>>();
let runs: StoredRun[] = load();
let activeRun: string | null = null;

function load(): StoredRun[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

function persist() {
  try {
    // Bỏ các mẩu chữ đang gõ; agent_output đã giữ toàn văn.
    const compact = runs.slice(0, 20).map((r) => ({
      summary: r.summary,
      events: r.summary.status === "running" ? r.events : r.events.filter((e) => e.type !== "agent_delta"),
    }));
    localStorage.setItem(KEY, JSON.stringify(compact));
  } catch {
    /* trình duyệt chặn lưu trữ: lịch sử chỉ còn trong phiên này */
  }
}

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function startRun(brief: string): string {
  const id = crypto.randomUUID();
  const run: StoredRun = {
    summary: { id, brief, mode: "demo", status: "running", createdAt: Date.now(), finishedAt: null, driveLink: null },
    events: [],
  };
  runs.unshift(run);
  activeRun = id;
  const emit = (input: StudioEventInput) => {
    const event = { ...input, at: Date.now() } as StudioEvent;
    run.events.push(event);
    listeners.get(id)?.forEach((l) => l(event));
  };
  emit({ type: "run_started", runId: id, brief, mode: "demo" });
  runDemo(team as TeamDef, brief, emit).finally(() => {
    run.summary.status = "done";
    run.summary.finishedAt = Date.now();
    activeRun = null;
    persist();
  });
  persist();
  return id;
}

const realFetch = window.fetch.bind(window);

window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) return realFetch(input, init);
  const method = (init?.method ?? "GET").toUpperCase();
  const path = url.pathname;
  const runId = path.match(/^\/api\/runs\/([^/]+)/)?.[1];

  if (path === "/api/config") {
    return json({
      team,
      mode: "demo",
      activeRun,
      tools: { web_search: true, generate_image: true, drive: false },
      google: { configured: false, connected: false, account: null },
    });
  }
  if (path === "/api/runs" && method === "GET") return json(runs.map((r) => r.summary));
  if (path === "/api/runs" && method === "POST") {
    const brief = String(JSON.parse(String(init?.body ?? "{}")).brief ?? "").trim();
    if (!brief) return json({ error: "Hãy nhập yêu cầu." }, 400);
    if (activeRun) return json({ error: "Đội đang bận với yêu cầu khác.", runId: activeRun }, 409);
    return json({ runId: startRun(brief) }, 201);
  }
  if (runId && method === "DELETE") {
    runs = runs.filter((r) => r.summary.id !== runId || r.summary.status === "running");
    persist();
    return json(null, 204);
  }
  if (runId && path.endsWith("/drive")) {
    return json({ error: "Bản demo trên web không kết nối Google Drive. Hãy chạy app trên máy của bạn." }, 400);
  }
  return json({ error: "Không có trong bản demo." }, 404);
};

/** Thay EventSource: phát lại sự kiện đã có rồi tiếp tục trực tiếp. */
class DemoEventSource {
  onmessage: ((m: { data: string }) => void) | null = null;
  private endHandlers: (() => void)[] = [];
  private closed = false;
  private listener?: (e: StudioEvent) => void;
  private id: string;

  constructor(url: string) {
    this.id = url.match(/\/api\/runs\/([^/]+)\/events/)?.[1] ?? "";
    setTimeout(() => this.start(), 0);
  }

  private start() {
    const run = runs.find((r) => r.summary.id === this.id);
    if (!run || this.closed) return this.endHandlers.forEach((h) => h());
    const send = (e: StudioEvent) => !this.closed && this.onmessage?.({ data: JSON.stringify(e) });
    run.events.forEach(send);
    if (run.summary.status !== "running") return this.endHandlers.forEach((h) => h());
    this.listener = send;
    if (!listeners.has(this.id)) listeners.set(this.id, new Set());
    listeners.get(this.id)!.add(send);
  }

  addEventListener(type: string, handler: () => void) {
    if (type === "end") this.endHandlers.push(handler);
  }

  close() {
    this.closed = true;
    if (this.listener) listeners.get(this.id)?.delete(this.listener);
  }
}

(window as unknown as { EventSource: unknown }).EventSource = DemoEventSource;
