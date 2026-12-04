import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const staticDemo = mode === "static";
  return {
    plugins: [react()],
    // Bản demo tĩnh chạy được ở bất kỳ thư mục nào, gói vào một file JS duy nhất.
    base: staticDemo ? "./" : "/",
    define: staticDemo ? { "import.meta.env.VITE_STATIC_DEMO": JSON.stringify("1") } : {},
    server: {
      port: 5173,
      proxy: { "/api": "http://localhost:8787", "/images": "http://localhost:8787" },
    },
    build: {
      outDir: staticDemo ? "dist-static" : "dist",
      chunkSizeWarningLimit: 2000,
      ...(staticDemo ? { rollupOptions: { output: { inlineDynamicImports: true } } } : {}),
    },
  };
});
