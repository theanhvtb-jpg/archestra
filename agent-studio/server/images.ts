import { GoogleGenAI } from "@google/genai";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./db.js";

// Tạo ảnh bằng Google Gemini / Imagen. Cần GEMINI_API_KEY (lấy ở Google AI Studio).
const apiKey = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_IMAGE_MODEL ?? "imagen-4.0-generate-001";

export const IMAGE_DIR = path.join(DATA_DIR, "images");
mkdirSync(IMAGE_DIR, { recursive: true });

export const imagesConfigured = Boolean(apiKey);
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

export type AspectRatio = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";

/** Tạo một ảnh, lưu vào data/images và trả về đường dẫn web của ảnh. */
export async function generateImage(prompt: string, aspectRatio: AspectRatio = "1:1"): Promise<string> {
  if (!ai) throw new Error("Chưa cấu hình GEMINI_API_KEY nên không tạo được ảnh.");

  let base64: string | undefined;
  let mime = "image/png";

  if (MODEL.startsWith("imagen")) {
    const res = await ai.models.generateImages({
      model: MODEL,
      prompt,
      config: { numberOfImages: 1, aspectRatio, includeRaiReason: true },
    });
    const img = res.generatedImages?.[0];
    if (!img?.image?.imageBytes) {
      throw new Error(`Gemini không trả về ảnh${img?.raiFilteredReason ? `: ${img.raiFilteredReason}` : ""}.`);
    }
    base64 = img.image.imageBytes;
    mime = img.image.mimeType ?? mime;
  } else {
    // Các model Gemini có đầu ra ảnh (ví dụ gemini-2.5-flash-image)
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: `${prompt}\n\nTỉ lệ khung hình: ${aspectRatio}.`,
      config: { responseModalities: ["IMAGE", "TEXT"] },
    });
    const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) throw new Error("Gemini không trả về ảnh cho mô tả này.");
    base64 = part.inlineData.data;
    mime = part.inlineData.mimeType ?? mime;
  }

  const ext = mime.includes("jpeg") ? "jpg" : "png";
  const file = `${randomUUID()}.${ext}`;
  writeFileSync(path.join(IMAGE_DIR, file), Buffer.from(base64, "base64"));
  return `/images/${file}`;
}
