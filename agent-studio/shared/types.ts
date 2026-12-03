// Kiểu dữ liệu dùng chung giữa server và giao diện.

export interface AgentDef {
  id: string;
  name: string;
  role: string;
  /** Màu áo của nhân vật trong văn phòng 3D */
  color: string;
  /** Vị trí bàn làm việc trên sàn (x, z), đơn vị mét */
  desk: [number, number];
  /** Hướng nhân vật quay mặt (độ) */
  facing?: number;
  /** Mô tả chuyên môn, đưa vào system prompt */
  expertise: string;
  /** true với agent điều phối (chỉ có một) */
  coordinator?: boolean;
}

export interface TeamDef {
  studioName: string;
  tagline: string;
  agents: AgentDef[];
}

export type AgentStatus = "idle" | "planning" | "working" | "done" | "error";

export interface PlanTask {
  agent_id: string;
  task: string;
}

export interface PlanStage {
  title: string;
  tasks: PlanTask[];
}

export type StudioEvent =
  | { type: "run_started"; runId: string; brief: string; mode: "live" | "demo"; at: number }
  | { type: "agent_status"; agentId: string; status: AgentStatus; task?: string; at: number }
  | { type: "agent_delta"; agentId: string; text: string; at: number }
  | { type: "agent_output"; agentId: string; output: string; at: number }
  | { type: "handoff"; from: string; to: string; note: string; at: number }
  | { type: "plan"; summary: string; stages: PlanStage[]; at: number }
  | { type: "log"; text: string; at: number }
  | { type: "run_done"; final: string; at: number }
  | { type: "run_error"; message: string; at: number };

export type StudioEventInput = StudioEvent extends infer E
  ? E extends { at: number }
    ? Omit<E, "at">
    : never
  : never;
