import { ApiError, GoogleGenAI, type Content, type FunctionDeclaration, type Part } from "@google/genai";
import type { AgentDef, StudioEventInput } from "../shared/types.js";
import { describeToolCall, runClientTool, toolSpecsFor } from "./tools.js";

// Chạy agent bằng Google Gemini (STUDIO_PROVIDER=gemini). Chỉ cần GEMINI_API_KEY.
type Emit = (e: StudioEventInput) => void;

export const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
const MAX_TURNS = 12;

let client: GoogleGenAI | null = null;
function ai(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) throw new Error("Thiếu GEMINI_API_KEY.");
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

/** Lập kế hoạch: Gemini trả JSON đúng theo schema. */
export async function geminiJson(system: string, user: string, schema: unknown): Promise<unknown> {
  const res = await ai().models.generateContent({
    model: GEMINI_MODEL,
    contents: user,
    config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: schema },
  });
  checkBlocked(res.promptFeedback?.blockReason, res.candidates?.[0]?.finishReason);
  const text = res.text;
  if (!text) throw new Error("Gemini không trả về kế hoạch.");
  return JSON.parse(text);
}

/**
 * Tìm kiếm web bằng Google Search grounding, trả về bản tóm tắt kèm nguồn.
 * Chạy thành một lệnh gọi riêng để dùng chung được với các công cụ khác của agent.
 */
async function googleSearch(query: string): Promise<string> {
  const res = await ai().models.generateContent({
    model: GEMINI_MODEL,
    contents: query,
    config: {
      tools: [{ googleSearch: {} }],
      systemInstruction:
        "Tìm trên Google và tóm tắt những thông tin liên quan nhất, có số liệu và ngày tháng nếu có. Trả lời bằng tiếng Việt, ngắn gọn.",
    },
  });
  const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources = chunks
    .map((c) => c.web)
    .filter((w): w is { title?: string; uri?: string } => Boolean(w?.uri))
    .slice(0, 8)
    .map((w) => `- ${w.title ?? w.uri}: ${w.uri}`);
  return `${res.text ?? "Không tìm thấy kết quả."}${sources.length ? `\n\nNguồn:\n${sources.join("\n")}` : ""}`;
}

const WEB_SEARCH_DECL: FunctionDeclaration = {
  name: "web_search",
  description: "Tìm thông tin mới trên Google. Trả về bản tóm tắt kèm danh sách nguồn (tên trang + link).",
  parametersJsonSchema: {
    type: "object",
    properties: { query: { type: "string", description: "Câu truy vấn tìm kiếm" } },
    required: ["query"],
  },
};

/** Vòng lặp của một agent trên Gemini: gọi model, chạy công cụ được yêu cầu, gửi kết quả lại, lặp đến khi xong. */
export async function geminiAgentLoop(agent: AgentDef, system: string, user: string, emit: Emit): Promise<string> {
  const spec = toolSpecsFor(agent.tools);
  const declarations: FunctionDeclaration[] = [
    ...(spec.webSearch ? [WEB_SEARCH_DECL] : []),
    ...spec.client.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })),
  ];
  const contents: Content[] = [{ role: "user", parts: [{ text: user }] }];
  const texts: string[] = [];
  const onText = (text: string) => emit({ type: "agent_delta", agentId: agent.id, text });

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = await ai().models.generateContentStream({
      model: GEMINI_MODEL,
      contents,
      config: {
        systemInstruction: system,
        ...(declarations.length ? { tools: [{ functionDeclarations: declarations }] } : {}),
      },
    });

    // Giữ nguyên mọi part (kể cả chữ ký suy nghĩ) để gửi lại đúng như Gemini yêu cầu.
    const parts: Part[] = [];
    let finish: string | undefined;
    let blocked: string | undefined;
    for await (const chunk of stream) {
      const cand = chunk.candidates?.[0];
      for (const p of cand?.content?.parts ?? []) {
        parts.push(p);
        if (p.text && !p.thought) onText(p.text);
      }
      finish = cand?.finishReason ?? finish;
      blocked = chunk.promptFeedback?.blockReason ?? blocked;
    }
    checkBlocked(blocked, finish);
    contents.push({ role: "model", parts });

    const turnText = parts
      .filter((p) => p.text && !p.thought)
      .map((p) => p.text)
      .join("")
      .trim();
    if (turnText) {
      texts.push(turnText);
      onText("\n\n");
    }
    if (finish === "MAX_TOKENS") {
      texts.push("_(Kết quả bị cắt vì quá dài.)_");
      break;
    }

    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall!);
    if (calls.length === 0) break;

    const responses = await Promise.all(
      calls.map(async (call): Promise<Part> => {
        const name = call.name ?? "";
        const args = call.args ?? {};
        emit({ type: "agent_tool", agentId: agent.id, label: describeToolCall(name, args) });
        let content: string;
        let isError = false;
        if (name === "web_search" && spec.webSearch) {
          try {
            content = await googleSearch(String(args.query ?? ""));
          } catch (err) {
            content = describeGeminiError(err) ?? (err instanceof Error ? err.message : String(err));
            isError = true;
          }
        } else {
          const r = await runClientTool(name, args);
          content = r.content;
          isError = r.isError;
          if (r.image) emit({ type: "agent_tool", agentId: agent.id, label: "🖼 Ảnh mới", image: r.image });
        }
        if (isError) emit({ type: "agent_tool", agentId: agent.id, label: `⚠️ ${content}`, error: true });
        return { functionResponse: { id: call.id, name, response: isError ? { error: content } : { output: content } } };
      }),
    );
    contents.push({ role: "user", parts: responses });
    if (turn === MAX_TURNS - 1) texts.push("_(Dừng lại vì dùng công cụ quá nhiều lượt.)_");
  }
  return texts.join("\n\n").trim();
}

function checkBlocked(blockReason?: string, finishReason?: string) {
  if (blockReason) throw new Error(`Gemini chặn yêu cầu (${blockReason}).`);
  if (finishReason && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(finishReason)) {
    throw new Error(`Gemini dừng vì bộ lọc nội dung (${finishReason}).`);
  }
}

export function describeGeminiError(err: unknown): string | null {
  if (err instanceof ApiError) {
    if (err.status === 400 && /API key/i.test(err.message)) return "Khóa GEMINI_API_KEY không hợp lệ";
    if (err.status === 404) return `Không tìm thấy model "${GEMINI_MODEL}". Kiểm tra GEMINI_MODEL trong .env`;
    if (err.status === 429) return "Gemini báo vượt hạn mức, thử lại sau";
    return `Lỗi Gemini ${err.status}: ${err.message.slice(0, 200)}`;
  }
  return null;
}
