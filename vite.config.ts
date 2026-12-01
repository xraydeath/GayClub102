import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// base: "./" — сборку можно открыть с любого пути (GitHub Pages, локальный сервер).
// Фото мыши лежат в public/g102/ и копируются в dist/ как есть.
export default defineConfig({
  base: "./",
  plugins: [preact()],
  server: { port: 5173 },
});
