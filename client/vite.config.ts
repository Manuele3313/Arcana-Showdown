import { defineConfig, lazyPlugins } from "vite-plus";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: lazyPlugins(() => [react()]),
  resolve: { dedupe: ["react", "react-dom"] },
  server: { port: 5173 },
});
