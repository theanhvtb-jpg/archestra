import express from "express";
import { randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { StudioEvent, StudioEventInput, TeamDef } from "../shared/types.js";
import { Orchestrator } from "./orchestrator.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const team: TeamDef = JSON.parse(readFileSync(path.join(here, "team.json"), "utf8"));

// Chế độ thật khi có khóa API (hoặc STUDIO_LIVE=1 nếu dùng `ant auth login`).
const live =
  process.env.STUDIO_DEMO !== "1" &&
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.STUDIO_LIVE === "1");
const orchestrator = new Orchestrator(team, live);

interface Run {
  id: string;
  brief: string;
  events: StudioEvent[];
  listeners: Set<(e: StudioEvent) => void>;
  finished: boolean;
}
const runs = new Map<string, Run>();
let activeRun: string | null = null;

const app = express();
app.use(express.json({ limit: "200kb" }));

app.get("/api/config", (_req, res) => {
  res.json({ team, mode: orchestrator.mode, activeRun });
});

app.post("/api/runs", (req, res) => {
  const brief = typeof req.body?.brief === "string" ? req.body.brief.trim() : "";
  if (!brief) return void res.status(400).json({ error: "Hãy nhập yêu cầu." });
  if (brief.length > 8000) return void res.status(400).json({ error: "Yêu cầu quá dài (tối đa 8000 ký tự)." });
  if (activeRun && !runs.get(activeRun)?.finished)
    return void res.status(409).json({ error: "Đội đang bận với yêu cầu khác.", runId: activeRun });

  const run: Run = { id: randomUUID(), brief, events: [], listeners: new Set(), finished: false };
  runs.set(run.id, run);
  activeRun = run.id;

  const emit = (input: StudioEventInput) => {
    const event = { ...input, at: Date.now() } as StudioEvent;
    run.events.push(event);
    for (const l of run.listeners) l(event);
  };

  emit({ type: "run_started", runId: run.id, brief, mode: orchestrator.mode });
  orchestrator
    .run(brief, emit)
    .catch((err) => emit({ type: "run_error", message: err instanceof Error ? err.message : String(err) }))
    .finally(() => {
      run.finished = true;
    });

  res.status(201).json({ runId: run.id });
});

// Luồng sự kiện thời gian thực (Server-Sent Events). Phát lại các sự kiện cũ rồi tiếp tục trực tiếp.
app.get("/api/runs/:id/events", (req, res) => {
  const run = runs.get(req.params.id);
  if (!run) return void res.status(404).end();
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const send = (e: StudioEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  run.events.forEach(send);
  run.listeners.add(send);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => {
    clearInterval(ping);
    run.listeners.delete(send);
  });
});

const dist = path.join(here, "..", "dist");
if (process.env.NODE_ENV === "production" && existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => {
  console.log(`Agent Studio server: http://localhost:${port}  (chế độ: ${orchestrator.mode})`);
});
