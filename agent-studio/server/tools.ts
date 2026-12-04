import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { ToolName } from "../shared/types.js";
import { driveConnected, driveCreateDoc, driveRead, driveSearch } from "./google.js";
import { generateImage, imagesConfigured } from "./images.js";
export { describeToolCall } from "../shared/describe.js";

type Tool = Anthropic.Beta.BetaToolUnion;

/** Công cụ nào đang dùng được (đủ khóa / đã đăng nhập). */
export function availableTools(): Record<ToolName, boolean> {
  return { web_search: true, generate_image: imagesConfigured, drive: driveConnected() };
}

const ImageInput = z.object({
  prompt: z.string().min(3),
  aspect_ratio: z.enum(["1:1", "16:9", "9:16", "4:3", "3:4"]).optional(),
});
const DriveSearchInput = z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(25).optional() });
const DriveReadInput = z.object({ file_id: z.string().min(5) });
const DriveCreateInput = z.object({ title: z.string().min(1).max(200), content: z.string().min(1) });

const CLIENT_TOOLS: Record<string, { schema: z.ZodType; def: Tool }> = {
  generate_image: {
    schema: ImageInput,
    def: {
      name: "generate_image",
      description:
        "Tạo một ảnh minh hoạ bằng Google Gemini/Imagen từ mô tả. Viết prompt bằng tiếng Anh, mô tả chi tiết chủ thể, bối cảnh, phong cách, ánh sáng, góc máy. Trả về đường dẫn ảnh; hãy chèn ảnh vào kết quả bằng cú pháp Markdown ![mô tả](đường-dẫn). Mỗi ảnh tốn phí, chỉ tạo những ảnh thật sự cần (thường 1-3 ảnh).",
      input_schema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Mô tả ảnh cần tạo, bằng tiếng Anh" },
          aspect_ratio: { type: "string", enum: ["1:1", "16:9", "9:16", "4:3", "3:4"], description: "Tỉ lệ khung hình" },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
  },
  drive_search: {
    schema: DriveSearchInput,
    def: {
      name: "drive_search",
      description:
        "Tìm file trong Google Drive của chủ studio theo tên hoặc nội dung. Trả về danh sách file (id, tên, loại, ngày sửa, link). Dùng khi cần tài liệu nội bộ: brief, kế hoạch, số liệu, kịch bản cũ.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Từ khoá tìm kiếm" },
          limit: { type: "integer", description: "Số file tối đa (1-25), mặc định 10" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
  },
  drive_read: {
    schema: DriveReadInput,
    def: {
      name: "drive_read",
      description:
        "Đọc nội dung một file trong Google Drive theo id (lấy từ drive_search). Đọc được Google Docs, Sheets (dạng CSV), Slides và file văn bản.",
      input_schema: {
        type: "object",
        properties: { file_id: { type: "string", description: "id của file" } },
        required: ["file_id"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
  },
  drive_create_doc: {
    schema: DriveCreateInput,
    def: {
      name: "drive_create_doc",
      description:
        "Tạo một Google Docs mới trong Drive của chủ studio từ nội dung Markdown. Chỉ dùng khi việc được giao yêu cầu lưu tài liệu vào Drive. Trả về link tài liệu.",
      input_schema: {
        type: "object",
        properties: {
          title: { type: "string", description: "Tên tài liệu" },
          content: { type: "string", description: "Nội dung Markdown" },
        },
        required: ["title", "content"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
  },
};

/** Công cụ của agent ở dạng trung lập, dùng cho các nhà cung cấp không phải Claude. */
export function toolSpecsFor(agentTools: ToolName[] | undefined): {
  webSearch: boolean;
  client: { name: string; description: string; input_schema: unknown }[];
} {
  const avail = availableTools();
  const want = new Set(agentTools ?? []);
  const names = [
    ...(want.has("generate_image") && avail.generate_image ? ["generate_image"] : []),
    ...(want.has("drive") && avail.drive ? ["drive_search", "drive_read", "drive_create_doc"] : []),
  ];
  return {
    webSearch: want.has("web_search"),
    client: names.map((n) => {
      const d = CLIENT_TOOLS[n].def as { name: string; description?: string; input_schema: unknown };
      return { name: d.name, description: d.description ?? "", input_schema: d.input_schema };
    }),
  };
}

/** Danh sách công cụ gửi cho Claude, theo quyền của từng agent và những gì đang dùng được. */
export function toolsFor(agentTools: ToolName[] | undefined): Tool[] {
  const avail = availableTools();
  const out: Tool[] = [];
  const want = new Set(agentTools ?? []);
  if (want.has("web_search")) out.push({ type: "web_search_20260209", name: "web_search", max_uses: 5 });
  if (want.has("generate_image") && avail.generate_image) out.push(CLIENT_TOOLS.generate_image.def);
  if (want.has("drive") && avail.drive) {
    out.push(CLIENT_TOOLS.drive_search.def, CLIENT_TOOLS.drive_read.def, CLIENT_TOOLS.drive_create_doc.def);
  }
  return out;
}

export interface ToolOutcome {
  content: string;
  isError: boolean;
  image?: string;
}

/** Chạy một công cụ phía app. Kiểm tra đầu vào trước khi chạy. */
export async function runClientTool(name: string, input: unknown): Promise<ToolOutcome> {
  const tool = CLIENT_TOOLS[name];
  if (!tool) return { content: `Không có công cụ ${name}.`, isError: true };
  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) {
    return { content: `Đầu vào không hợp lệ: ${parsed.error.issues.map((x) => x.message).join("; ")}`, isError: true };
  }
  try {
    switch (name) {
      case "generate_image": {
        const p = parsed.data as z.infer<typeof ImageInput>;
        const url = await generateImage(p.prompt, p.aspect_ratio);
        return { content: `Đã tạo ảnh: ${url}`, isError: false, image: url };
      }
      case "drive_search": {
        const p = parsed.data as z.infer<typeof DriveSearchInput>;
        const files = await driveSearch(p.query, p.limit);
        return { content: files.length ? JSON.stringify(files, null, 1) : "Không tìm thấy file nào.", isError: false };
      }
      case "drive_read": {
        const p = parsed.data as z.infer<typeof DriveReadInput>;
        const r = await driveRead(p.file_id);
        return {
          content: `# ${r.name}\n\n${r.text}${r.truncated ? "\n\n[Nội dung đã bị cắt bớt vì quá dài.]" : ""}`,
          isError: false,
        };
      }
      case "drive_create_doc": {
        const p = parsed.data as z.infer<typeof DriveCreateInput>;
        const f = await driveCreateDoc(p.title, p.content);
        return { content: `Đã tạo tài liệu "${f.name}": ${f.webViewLink}`, isError: false };
      }
    }
  } catch (err) {
    return { content: err instanceof Error ? err.message : String(err), isError: true };
  }
  return { content: `Không có công cụ ${name}.`, isError: true };
}
