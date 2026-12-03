import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { AgentDef, PlanStage, StudioEventInput, TeamDef } from "../shared/types.js";

type Emit = (e: StudioEventInput) => void;
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

const MODEL = process.env.STUDIO_MODEL ?? "claude-opus-5-5";
const PLAN_EFFORT = (process.env.STUDIO_PLAN_EFFORT ?? "medium") as Effort;
const WORK_EFFORT = (process.env.STUDIO_WORK_EFFORT ?? "medium") as Effort;
// Nếu Claude từ chối một yêu cầu vì lý do an toàn, API tự chạy lại trên model dự phòng.
const FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

const PlanSchema = z.object({
  summary: z.string().describe("Tóm tắt kế hoạch trong 1-2 câu, nói với chủ studio"),
  stages: z
    .array(
      z.object({
        title: z.string().describe("Tên giai đoạn ngắn gọn"),
        tasks: z.array(
          z.object({
            agent_id: z.string().describe("id của agent chuyên môn"),
            task: z.string().describe("Việc cụ thể giao cho agent này, 1-3 câu"),
          }),
        ),
      }),
    )
    .describe("Các giai đoạn chạy lần lượt; các việc trong cùng giai đoạn chạy song song"),
});

const LANGUAGE_RULE =
  "Luôn trả lời bằng tiếng Việt, trình bày bằng Markdown gọn gàng (tiêu đề ngắn, gạch đầu dòng). Đi thẳng vào nội dung, không chào hỏi.";

export class Orchestrator {
  private client: Anthropic | null;

  constructor(private team: TeamDef, live: boolean) {
    this.client = live ? new Anthropic() : null;
  }

  get mode(): "live" | "demo" {
    return this.client ? "live" : "demo";
  }

  private get coordinator(): AgentDef {
    return this.team.agents.find((a) => a.coordinator) ?? this.team.agents[0];
  }

  private get specialists(): AgentDef[] {
    return this.team.agents.filter((a) => a.id !== this.coordinator.id);
  }

  async run(brief: string, emit: Emit): Promise<void> {
    const coord = this.coordinator;
    emit({ type: "agent_status", agentId: coord.id, status: "planning", task: "Lên kế hoạch" });
    emit({ type: "log", text: `${coord.name} nhận yêu cầu và đang lên kế hoạch…` });

    const plan = this.client ? await this.planLive(brief) : await demoPlan(brief, this.specialists);
    emit({ type: "plan", summary: plan.summary, stages: plan.stages });
    emit({ type: "agent_status", agentId: coord.id, status: "idle", task: "Theo dõi tiến độ" });

    const outputs: { agent: AgentDef; task: string; output: string }[] = [];
    for (const [i, stage] of plan.stages.entries()) {
      emit({ type: "log", text: `Giai đoạn ${i + 1}: ${stage.title}` });
      const results = await Promise.all(
        stage.tasks.map(async (t) => {
          const agent = this.specialists.find((a) => a.id === t.agent_id)!;
          emit({ type: "handoff", from: coord.id, to: agent.id, note: t.task });
          emit({ type: "agent_status", agentId: agent.id, status: "working", task: t.task });
          try {
            const output = this.client
              ? await this.workLive(agent, brief, t.task, outputs, (text) =>
                  emit({ type: "agent_delta", agentId: agent.id, text }),
                )
              : await demoWork(agent, brief, t.task, (text) =>
                  emit({ type: "agent_delta", agentId: agent.id, text }),
                );
            emit({ type: "agent_output", agentId: agent.id, output });
            emit({ type: "agent_status", agentId: agent.id, status: "done", task: t.task });
            emit({ type: "handoff", from: agent.id, to: coord.id, note: "Đã xong" });
            return { agent, task: t.task, output };
          } catch (err) {
            const message = describeError(err);
            emit({ type: "agent_status", agentId: agent.id, status: "error", task: message });
            emit({ type: "log", text: `${agent.name} gặp lỗi: ${message}` });
            return { agent, task: t.task, output: `(Không hoàn thành: ${message})` };
          }
        }),
      );
      outputs.push(...results);
    }

    emit({ type: "agent_status", agentId: coord.id, status: "working", task: "Tổng hợp kết quả" });
    emit({ type: "log", text: `${coord.name} đang tổng hợp kết quả cuối cùng…` });
    const final = this.client
      ? await this.synthesizeLive(brief, outputs, (text) =>
          emit({ type: "agent_delta", agentId: coord.id, text }),
        )
      : await demoSynthesis(brief, outputs, (text) => emit({ type: "agent_delta", agentId: coord.id, text }));
    emit({ type: "agent_output", agentId: coord.id, output: final });
    emit({ type: "agent_status", agentId: coord.id, status: "done", task: "Hoàn tất" });
    emit({ type: "run_done", final });
  }

  // ---------- Gọi Claude thật ----------

  private async planLive(brief: string): Promise<{ summary: string; stages: PlanStage[] }> {
    const roster = this.specialists
      .map((a) => `- id: ${a.id} | ${a.name} — ${a.role}: ${a.expertise}`)
      .join("\n");
    const msg = await this.client!.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      ...FALLBACK,
      output_config: { effort: PLAN_EFFORT, format: zodOutputFormat(PlanSchema) },
      system: [
        `Bạn là ${this.coordinator.name}, ${this.coordinator.role} của ${this.team.studioName}. ${this.coordinator.expertise}`,
        "Nhiệm vụ: đọc yêu cầu của chủ studio và lập kế hoạch giao việc cho đội.",
        `Đội của bạn:\n${roster}`,
        "Chỉ dùng những agent thực sự cần cho yêu cầu này. Chia thành 2-4 giai đoạn: việc nào cần kết quả của việc khác thì để ở giai đoạn sau; việc độc lập thì để cùng giai đoạn để chạy song song. Mỗi agent tối đa một việc mỗi giai đoạn.",
        LANGUAGE_RULE,
      ].join("\n\n"),
      messages: [{ role: "user", content: brief }],
    });
    if (msg.stop_reason === "refusal") throw new Error("Claude từ chối lập kế hoạch cho yêu cầu này.");
    const parsed = msg.parsed_output;
    if (!parsed) throw new Error("Không đọc được kế hoạch từ phản hồi của Claude.");

    // Bỏ các việc giao cho agent không tồn tại hoặc trùng agent trong cùng giai đoạn.
    const valid = new Set(this.specialists.map((a) => a.id));
    const stages = parsed.stages
      .map((s) => {
        const seen = new Set<string>();
        return {
          title: s.title,
          tasks: s.tasks.filter((t) => valid.has(t.agent_id) && !seen.has(t.agent_id) && seen.add(t.agent_id)),
        };
      })
      .filter((s) => s.tasks.length > 0);
    if (stages.length === 0) throw new Error("Kế hoạch không giao việc cho agent nào.");
    return { summary: parsed.summary, stages };
  }

  private async workLive(
    agent: AgentDef,
    brief: string,
    task: string,
    previous: { agent: AgentDef; task: string; output: string }[],
    onText: (t: string) => void,
  ): Promise<string> {
    const context = previous.length
      ? previous.map((p) => `### ${p.agent.name} (${p.agent.role})\nViệc: ${p.task}\n\n${p.output}`).join("\n\n---\n\n")
      : "(Chưa có — bạn là một trong những người làm đầu tiên.)";
    const stream = this.client!.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      ...FALLBACK,
      output_config: { effort: WORK_EFFORT },
      system: [
        `Bạn là ${agent.name}, phụ trách ${agent.role} tại ${this.team.studioName}. ${agent.expertise}`,
        "Bạn nhận việc từ trưởng nhóm điều phối. Chỉ làm đúng phần việc được giao, dựa trên yêu cầu gốc và kết quả đồng đội đã làm. Kết quả phải dùng được ngay, cụ thể, không lan man; khoảng 150-400 từ trừ khi việc cần dài hơn.",
        LANGUAGE_RULE,
      ].join("\n\n"),
      messages: [
        {
          role: "user",
          content: `## Yêu cầu gốc của chủ studio\n${brief}\n\n## Kết quả của đồng đội\n${context}\n\n## Việc của bạn\n${task}`,
        },
      ],
    });
    stream.on("text", onText);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("Claude từ chối phần việc này.");
    return textOf(msg.content);
  }

  private async synthesizeLive(
    brief: string,
    outputs: { agent: AgentDef; task: string; output: string }[],
    onText: (t: string) => void,
  ): Promise<string> {
    const body = outputs.map((p) => `### ${p.agent.name} (${p.agent.role})\n${p.output}`).join("\n\n---\n\n");
    const stream = this.client!.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      ...FALLBACK,
      output_config: { effort: WORK_EFFORT },
      system: [
        `Bạn là ${this.coordinator.name}, ${this.coordinator.role} của ${this.team.studioName}.`,
        "Gom kết quả của cả đội thành một bản bàn giao hoàn chỉnh cho chủ studio: mở đầu bằng 2-3 câu tóm tắt, sau đó là sản phẩm cuối cùng đã chỉnh cho nhất quán, cuối cùng là danh sách việc chủ studio cần làm tiếp. Sửa các chỗ mâu thuẫn giữa các thành viên thay vì chép nguyên.",
        LANGUAGE_RULE,
      ].join("\n\n"),
      messages: [{ role: "user", content: `## Yêu cầu gốc\n${brief}\n\n## Kết quả của đội\n${body}` }],
    });
    stream.on("text", onText);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("Claude từ chối tổng hợp kết quả.");
    return textOf(msg.content);
  }
}

function textOf(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
}

function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "Khóa API không hợp lệ";
  if (err instanceof Anthropic.RateLimitError) return "Vượt giới hạn tốc độ, thử lại sau";
  if (err instanceof Anthropic.APIError) return `Lỗi API ${err.status ?? ""}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

// ---------- Chế độ demo (không cần khóa API) ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function typeOut(text: string, onText: (t: string) => void, speed = 18): Promise<string> {
  const words = text.split(/(\s+)/);
  for (let i = 0; i < words.length; i += 3) {
    onText(words.slice(i, i + 3).join(""));
    await sleep(speed + Math.random() * speed);
  }
  return text;
}

async function demoPlan(brief: string, specialists: AgentDef[]): Promise<{ summary: string; stages: PlanStage[] }> {
  await sleep(1200);
  const pick = (id: string) => specialists.find((a) => a.id === id);
  const t = (id: string, task: string) => (pick(id) ? [{ agent_id: id, task }] : []);
  const stages: PlanStage[] = [
    { title: "Tìm hiểu", tasks: [...t("researcher", "Phân tích khán giả mục tiêu và xu hướng liên quan đến yêu cầu.")] },
    {
      title: "Sáng tạo",
      tasks: [
        ...t("writer", "Viết kịch bản ngắn dựa trên insight nghiên cứu."),
        ...t("visual", "Phác thảo storyboard và phong cách hình ảnh."),
        ...t("audio", "Đề xuất nhạc nền và hiệu ứng âm thanh."),
      ],
    },
    {
      title: "Hoàn thiện",
      tasks: [
        ...t("editor", "Lên timeline dựng và nhịp cắt."),
        ...t("marketing", "Viết tiêu đề, mô tả, hashtag và lịch đăng."),
      ],
    },
    { title: "Kiểm định", tasks: [...t("qa", "Rà soát toàn bộ và liệt kê điểm cần sửa.")] },
  ].filter((s) => s.tasks.length > 0);
  return { summary: `(Demo) Chia yêu cầu "${brief.slice(0, 60)}" thành ${stages.length} giai đoạn cho đội.`, stages };
}

async function demoWork(agent: AgentDef, brief: string, task: string, onText: (t: string) => void): Promise<string> {
  await sleep(500 + Math.random() * 800);
  const text = [
    `### ${agent.role} — ${agent.name}`,
    `**Việc được giao:** ${task}`,
    "",
    `- Đây là kết quả mẫu ở **chế độ demo** cho yêu cầu: _${brief.slice(0, 80)}_.`,
    `- Khi bạn đặt \`ANTHROPIC_API_KEY\`, ${agent.name} sẽ thực sự làm việc bằng Claude, dựa trên kết quả của đồng đội trước đó.`,
    `- Chuyên môn: ${agent.expertise}`,
  ].join("\n");
  return typeOut(text, onText);
}

async function demoSynthesis(
  brief: string,
  outputs: { agent: AgentDef; task: string; output: string }[],
  onText: (t: string) => void,
): Promise<string> {
  const text = [
    "## Bản tổng hợp (demo)",
    `Yêu cầu: _${brief}_`,
    "",
    ...outputs.map((o) => `- **${o.agent.name}** (${o.agent.role}): ${o.task}`),
    "",
    "Bật chế độ thật bằng cách đặt `ANTHROPIC_API_KEY` rồi khởi động lại server.",
  ].join("\n");
  return typeOut(text, onText, 12);
}
