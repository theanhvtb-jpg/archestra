import { useCallback, useEffect, useReducer, useRef } from "react";
import type { AgentStatus, PlanStage, RunSummary, StudioEvent, TeamDef, ToolName } from "../shared/types";

export interface AgentState {
  status: AgentStatus;
  task?: string;
  output: string;
  lastActivity: number;
  lastTool?: string;
}

export interface GoogleState {
  configured: boolean;
  connected: boolean;
  account: string | null;
}

export interface Handoff {
  id: number;
  from: string;
  to: string;
  at: number;
}

export interface StudioState {
  team: TeamDef | null;
  mode: "live" | "demo" | null;
  provider: string | null;
  model: string | null;
  tools: Record<ToolName, boolean> | null;
  google: GoogleState | null;
  history: RunSummary[];
  runId: string | null;
  brief: string;
  running: boolean;
  agents: Record<string, AgentState>;
  plan: { summary: string; stages: PlanStage[] } | null;
  log: { at: number; text: string }[];
  handoffs: Handoff[];
  final: string;
  error: string | null;
}

type Action =
  | { type: "config"; team: TeamDef; mode: "live" | "demo"; provider?: string; model?: string | null; tools: Record<ToolName, boolean>; google: GoogleState }
  | { type: "history"; runs: RunSummary[] }
  | { type: "reset"; runId: string }
  | { type: "event"; event: StudioEvent }
  | { type: "error"; message: string }
  | { type: "prune"; before: number };

const blankAgents = (team: TeamDef | null) =>
  Object.fromEntries(
    (team?.agents ?? []).map((a) => [a.id, { status: "idle", output: "", lastActivity: 0 } as AgentState]),
  );

const initial: StudioState = {
  team: null,
  mode: null,
  provider: null,
  model: null,
  tools: null,
  google: null,
  history: [],
  runId: null,
  brief: "",
  running: false,
  agents: {},
  plan: null,
  log: [],
  handoffs: [],
  final: "",
  error: null,
};

let handoffSeq = 0;

function nameOf(s: StudioState, id: string) {
  return s.team?.agents.find((a) => a.id === id)?.name ?? id;
}

function reducer(s: StudioState, a: Action): StudioState {
  switch (a.type) {
    case "config":
      return {
        ...s,
        team: a.team,
        mode: s.mode ?? a.mode,
        provider: a.provider ?? null,
        model: a.model ?? null,
        tools: a.tools,
        google: a.google,
        agents: s.team ? s.agents : blankAgents(a.team),
      };
    case "history":
      return { ...s, history: a.runs };
    case "reset":
      return {
        ...s,
        runId: a.runId,
        running: true,
        agents: blankAgents(s.team),
        plan: null,
        log: [],
        handoffs: [],
        final: "",
        error: null,
      };
    case "error":
      return { ...s, error: a.message, running: false };
    case "prune":
      return { ...s, handoffs: s.handoffs.filter((h) => h.at >= a.before) };
    case "event": {
      const e = a.event;
      const patchAgent = (id: string, p: Partial<AgentState>) => ({
        ...s.agents,
        [id]: { ...(s.agents[id] ?? { status: "idle", output: "", lastActivity: 0 }), ...p },
      });
      switch (e.type) {
        case "run_started":
          return { ...s, brief: e.brief, log: [...s.log, { at: e.at, text: "Đã nhận yêu cầu." }] };
        case "agent_status":
          return {
            ...s,
            agents: patchAgent(e.agentId, {
              status: e.status,
              task: e.task,
              lastActivity: e.at,
              ...(e.status === "working" ? {} : { lastTool: undefined }),
            }),
          };
        case "agent_tool":
          return {
            ...s,
            agents: patchAgent(e.agentId, { lastTool: e.label, lastActivity: e.at }),
            log: [...s.log, { at: e.at, text: `${nameOf(s, e.agentId)}: ${e.label}` }],
          };
        case "agent_delta": {
          const prev = s.agents[e.agentId]?.output ?? "";
          return { ...s, agents: patchAgent(e.agentId, { output: prev + e.text, lastActivity: e.at }) };
        }
        case "agent_output":
          return { ...s, agents: patchAgent(e.agentId, { output: e.output, lastActivity: e.at }) };
        case "handoff":
          return {
            ...s,
            handoffs: [...s.handoffs, { id: ++handoffSeq, from: e.from, to: e.to, at: Date.now() }],
            log:
              e.note === "Đã xong"
                ? [...s.log, { at: e.at, text: `${nameOf(s, e.from)} bàn giao kết quả.` }]
                : [...s.log, { at: e.at, text: `${nameOf(s, e.from)} → ${nameOf(s, e.to)}: ${e.note}` }],
          };
        case "plan":
          return { ...s, plan: { summary: e.summary, stages: e.stages }, log: [...s.log, { at: e.at, text: "Kế hoạch đã sẵn sàng." }] };
        case "log":
          return { ...s, log: [...s.log, { at: e.at, text: e.text }] };
        case "run_done":
          return { ...s, final: e.final, running: false, log: [...s.log, { at: e.at, text: "Hoàn tất!" }] };
        case "run_error":
          return { ...s, error: e.message, running: false, log: [...s.log, { at: e.at, text: `Lỗi: ${e.message}` }] };
      }
    }
  }
  return s;
}

export function useStudio() {
  const [state, dispatch] = useReducer(reducer, initial);
  const source = useRef<EventSource | null>(null);

  const loadConfig = useCallback(async () => {
    const c = await (await fetch("/api/config")).json();
    dispatch({
      type: "config",
      team: c.team,
      mode: c.mode,
      provider: c.provider,
      model: c.model,
      tools: c.tools,
      google: c.google,
    });
    return c as { activeRun: string | null };
  }, []);

  const loadHistory = useCallback(async () => {
    const runs = (await (await fetch("/api/runs")).json()) as RunSummary[];
    dispatch({ type: "history", runs });
  }, []);

  /** Mở một lần chạy: đang diễn ra thì xem trực tiếp, đã xong thì phát lại từ lịch sử. */
  const open = useCallback(
    (runId: string) => {
      source.current?.close();
      dispatch({ type: "reset", runId });
      const es = new EventSource(`/api/runs/${runId}/events`);
      const stop = () => {
        es.close();
        loadHistory();
      };
      es.onmessage = (m) => {
        const event = JSON.parse(m.data) as StudioEvent;
        dispatch({ type: "event", event });
        if (event.type === "run_done" || event.type === "run_error") stop();
      };
      es.addEventListener("end", stop);
      source.current = es;
    },
    [loadHistory],
  );

  useEffect(() => {
    loadConfig()
      .then((c) => {
        if (c.activeRun) open(c.activeRun);
      })
      .catch(() => dispatch({ type: "error", message: "Không kết nối được server." }));
    loadHistory().catch(() => {});
    const t = setInterval(() => dispatch({ type: "prune", before: Date.now() - 3000 }), 1000);
    return () => {
      clearInterval(t);
      source.current?.close();
    };
  }, [loadConfig, loadHistory, open]);

  const submit = useCallback(
    async (brief: string) => {
      const r = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief }),
      });
      const body = await r.json();
      if (r.status === 409 && body.runId) return open(body.runId);
      if (!r.ok) return dispatch({ type: "error", message: body.error ?? "Có lỗi xảy ra." });
      open(body.runId);
      loadHistory();
    },
    [open, loadHistory],
  );

  const remove = useCallback(
    async (runId: string) => {
      await fetch(`/api/runs/${runId}`, { method: "DELETE" });
      loadHistory();
    },
    [loadHistory],
  );

  const saveToDrive = useCallback(
    async (runId: string): Promise<string> => {
      const r = await fetch(`/api/runs/${runId}/drive`, { method: "POST" });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? "Không lưu được vào Drive.");
      loadHistory();
      return body.link;
    },
    [loadHistory],
  );

  const disconnectGoogle = useCallback(async () => {
    await fetch("/api/google/disconnect", { method: "POST" });
    await loadConfig();
  }, [loadConfig]);

  return { state, submit, open, remove, saveToDrive, disconnectGoogle };
}
