// Dùng chung cho server và bản demo chạy trên trình duyệt.

/** Mô tả ngắn cho giao diện khi agent dùng công cụ. */
export function describeToolCall(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => String(v ?? "").slice(0, 80);
  switch (name) {
    case "web_search":
      return `🔍 Tìm trên web: ${s(i.query)}`;
    case "generate_image":
      return `🎨 Tạo ảnh: ${s(i.prompt)}`;
    case "drive_search":
      return `📁 Tìm trong Drive: ${s(i.query)}`;
    case "drive_read":
      return `📄 Đọc file Drive`;
    case "drive_create_doc":
      return `📝 Tạo Google Docs: ${s(i.title)}`;
    default:
      return `🛠 ${name}`;
  }
}
