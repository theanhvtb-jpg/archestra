// Chế độ demo: mô phỏng cả đội làm việc mà không gọi Claude.
// Dùng cho server khi chưa có khóa API, và cho bản demo chạy hoàn toàn trên trình duyệt.
import { describeToolCall } from "./describe.js";
import type { AgentDef, PlanStage, StudioEventInput, TeamDef } from "./types.js";

type Emit = (e: StudioEventInput) => void;
type Outputs = { agent: AgentDef; task: string; output: string }[];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function typeOut(text: string, onText: (t: string) => void, speed = 16): Promise<string> {
  const words = text.split(/(\s+)/);
  for (let i = 0; i < words.length; i += 3) {
    onText(words.slice(i, i + 3).join(""));
    await sleep(speed + Math.random() * speed);
  }
  return text;
}

const TASKS: Record<string, [stage: number, task: string]> = {
  researcher: [0, "Tìm hiểu khán giả mục tiêu, xu hướng và đối thủ liên quan đến yêu cầu."],
  writer: [1, "Viết kịch bản dựa trên insight của nhóm nghiên cứu, có hook trong 3 giây đầu."],
  visual: [1, "Phác thảo storyboard theo cảnh và tạo ảnh minh hoạ phong cách."],
  audio: [1, "Chọn hướng nhạc nền, hiệu ứng âm thanh và giọng đọc."],
  editor: [2, "Lên timeline dựng, nhịp cắt và chữ trên màn hình."],
  marketing: [2, "Viết tiêu đề, caption, hashtag và đề xuất lịch đăng."],
  qa: [3, "Rà soát toàn bộ, liệt kê điểm cần sửa trước khi xuất bản."],
};
const STAGE_TITLES = ["Tìm hiểu", "Sáng tạo", "Hoàn thiện", "Kiểm định"];

// Nội dung mẫu cho từng vai trò; {b} được thay bằng yêu cầu của bạn.
const SAMPLES: Record<string, string> = {
  researcher: `**Khán giả chính:** 18–30 tuổi, thích trải nghiệm "chill", hay lưu video để đi sau.
**Xu hướng đang lên:** video POV góc nhìn thứ nhất, âm thanh ASMR, chữ to giữa màn hình.
**Đối thủ:** đa số chỉ quay toàn cảnh; ít ai kể một câu chuyện nhỏ có nhân vật.
**Insight:** người xem nhớ *cảm giác* hơn thông tin, nên mở đầu bằng một khoảnh khắc cụ thể.
_Nguồn (mẫu): báo cáo xu hướng nền tảng, 20 video top trong 30 ngày._`,
  writer: `**Hook (0–3s):** "Có một nơi ở đây mà mình chỉ muốn ngồi im…"
**Thân (3–45s):** 4 cảnh ngắn: đẩy cửa → mùi cà phê → góc sách → ánh nắng qua cửa sổ.
**Kết (45–60s):** lời mời nhẹ nhàng + địa chỉ trên màn hình.
**Lời thoại** ngắn, ngôi thứ nhất, không quá 90 từ cho cả video.`,
  visual: `- **Cảnh 1:** cận tay đẩy cửa gỗ, góc thấp, nắng sớm.
- **Cảnh 2:** macro hơi nước bốc lên từ tách, nền mờ.
- **Cảnh 3:** lia chậm qua kệ sách, tông nâu ấm.
- **Cảnh 4:** cửa sổ ngược sáng, nhân vật đọc sách.
**Bảng màu:** nâu gỗ, kem, xanh rêu. Đã tạo 2 ảnh moodboard (bản thật dùng Gemini).`,
  audio: `**Nhạc nền:** lo-fi acoustic, 75–85 BPM, không lời.
**Hiệu ứng:** tiếng chuông cửa, rót cà phê, lật trang sách (ASMR, để to hơn nhạc).
**Giọng đọc:** nữ, trầm, chậm; thu gần mic để có cảm giác thủ thỉ.`,
  editor: `**Timeline 60s:** hook 3s → 4 cảnh × ~10s → kết 12s.
**Nhịp cắt:** theo beat nhạc, chậm dần ở cảnh cửa sổ.
**Chữ trên màn hình:** tối đa 6 từ một lần, font tròn, đặt ở 1/3 dưới.
**Xuất:** 1080×1920, 30fps, có phụ đề tách riêng.`,
  marketing: `**Tiêu đề:** "Góc nhỏ để trốn cả thế giới ☕📚"
**Caption:** 2 câu + câu hỏi gợi bình luận ("Bạn hay gọi món gì khi đọc sách?").
**Hashtag:** 3 chung + 3 địa điểm + 2 ngách.
**Lịch đăng:** thứ 6 hoặc thứ 7, 19:30–21:00; đăng lại dạng Reels sau 2 ngày.`,
  qa: `**Cần sửa:**
1. Hook nói "ở đây" nhưng chưa có tên nơi: thêm chữ trên màn hình ở giây 2.
2. Nhạc nền: kiểm tra giấy phép thương mại trước khi đăng.
3. Caption có 2 emoji liền nhau: giữ 1 cho gọn.
**Đạt:** độ dài, tỉ lệ khung hình, phụ đề.`,
};

function sampleFor(agent: AgentDef, brief: string, task: string): string {
  const body =
    SAMPLES[agent.id] ??
    `- Kết quả mẫu cho vai trò **${agent.role}**.\n- Chuyên môn: ${agent.expertise}`;
  return `### ${agent.role} — ${agent.name}\n**Việc được giao:** ${task}\n\n${body}\n\n_Yêu cầu: ${brief.slice(0, 90)}_`;
}

export async function runDemo(team: TeamDef, brief: string, emit: Emit): Promise<void> {
  const coord = team.agents.find((a) => a.coordinator) ?? team.agents[0];
  const specialists = team.agents.filter((a) => a.id !== coord.id);

  emit({ type: "agent_status", agentId: coord.id, status: "planning", task: "Lên kế hoạch" });
  emit({ type: "log", text: `${coord.name} nhận yêu cầu và đang lên kế hoạch…` });
  await sleep(1400);

  const stages: PlanStage[] = STAGE_TITLES.map((title, i) => ({
    title,
    tasks: specialists
      .filter((a) => (TASKS[a.id]?.[0] ?? 1) === i)
      .map((a) => ({ agent_id: a.id, task: TASKS[a.id]?.[1] ?? `Đóng góp phần ${a.role.toLowerCase()} cho yêu cầu.` })),
  })).filter((s) => s.tasks.length > 0);

  emit({ type: "plan", summary: `(Demo) Chia việc thành ${stages.length} giai đoạn cho ${specialists.length} thành viên.`, stages });
  emit({ type: "agent_status", agentId: coord.id, status: "idle", task: "Theo dõi tiến độ" });

  const outputs: Outputs = [];
  for (const [i, stage] of stages.entries()) {
    emit({ type: "log", text: `Giai đoạn ${i + 1}: ${stage.title}` });
    const results = await Promise.all(
      stage.tasks.map(async (t) => {
        const agent = specialists.find((a) => a.id === t.agent_id)!;
        emit({ type: "handoff", from: coord.id, to: agent.id, note: t.task });
        emit({ type: "agent_status", agentId: agent.id, status: "working", task: t.task });
        await sleep(600 + Math.random() * 900);
        if (agent.tools?.includes("web_search")) {
          emit({ type: "agent_tool", agentId: agent.id, label: describeToolCall("web_search", { query: brief.slice(0, 50) }) });
          await sleep(1100);
        }
        if (agent.tools?.includes("generate_image")) {
          emit({ type: "agent_tool", agentId: agent.id, label: describeToolCall("generate_image", { prompt: "moodboard, warm tones" }) });
          await sleep(1100);
        }
        const output = await typeOut(sampleFor(agent, brief, t.task), (text) =>
          emit({ type: "agent_delta", agentId: agent.id, text }),
        );
        emit({ type: "agent_output", agentId: agent.id, output });
        emit({ type: "agent_status", agentId: agent.id, status: "done", task: t.task });
        emit({ type: "handoff", from: agent.id, to: coord.id, note: "Đã xong" });
        return { agent, task: t.task, output };
      }),
    );
    outputs.push(...results);
  }

  emit({ type: "agent_status", agentId: coord.id, status: "working", task: "Tổng hợp kết quả" });
  emit({ type: "log", text: `${coord.name} đang tổng hợp kết quả cuối cùng…` });
  const final = await typeOut(
    [
      "## Bản tổng hợp (demo)",
      `**Yêu cầu:** ${brief}`,
      "",
      "Đội đã hoàn thành ý tưởng, kịch bản, storyboard, âm thanh, kế hoạch dựng và phân phối, kèm danh sách điểm cần sửa.",
      "",
      "### Đã giao",
      ...outputs.map((o) => `- **${o.agent.name}** (${o.agent.role}): ${o.task}`),
      "",
      "### Việc của bạn tiếp theo",
      "1. Duyệt kịch bản và storyboard.",
      "2. Quay theo danh sách cảnh, rồi gửi lại để đội dựng.",
      "",
      "_Đây là bản demo với nội dung mẫu. Khi chạy với khóa API, mỗi agent sẽ làm thật bằng Claude, tìm web, tạo ảnh và dùng Google Drive._",
    ].join("\n"),
    (text) => emit({ type: "agent_delta", agentId: coord.id, text }),
    10,
  );
  emit({ type: "agent_output", agentId: coord.id, output: final });
  emit({ type: "agent_status", agentId: coord.id, status: "done", task: "Hoàn tất" });
  emit({ type: "run_done", final });
}
