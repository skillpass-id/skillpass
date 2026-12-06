import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  worker: {
    format: "es",
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
});
