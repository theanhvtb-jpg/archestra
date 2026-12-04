import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Bản demo tĩnh (npm run build:static) dùng backend giả lập trong trình duyệt.
const boot = import.meta.env.VITE_STATIC_DEMO === "1" ? import("./staticBackend") : Promise.resolve();

boot.then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
