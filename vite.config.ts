import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";

export default defineConfig(({ command, isPreview }) => {
  const enableDevHttps = command === "serve" && !isPreview;
  const enablePreviewHttps =
    command === "serve" &&
    Boolean(isPreview) &&
    process.env.VITE_PREVIEW_HTTPS === "true";
  const enableBasicSsl = enableDevHttps || enablePreviewHttps;

  const apiTarget = process.env.VITE_API_ORIGIN ?? "http://localhost:4000";

  return {
    plugins: enableBasicSsl ? [react(), basicSsl()] : [react()],
    appType: "spa",
    server: {
      host: "0.0.0.0",
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
    preview: {
      host: "0.0.0.0",
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: "app-dist",
      emptyOutDir: true,
    },
  };
});
