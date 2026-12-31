import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import electron from "vite-plugin-electron"
import babel from "@rolldown/plugin-babel"

// The dev server needs inline scripts (React refresh), its websocket and the react-scan script
function contentSecurityPolicy(): Plugin {
  return {
    name: "content-security-policy",
    transformIndexHtml(_html, context) {
      const dev = Boolean(context.server)
      const policy = [
        "default-src 'self'",
        `script-src 'self'${dev ? " 'unsafe-inline' https://unpkg.com" : ""}`,
        "style-src 'self' 'unsafe-inline'",
        // Release notes may embed images hosted on GitHub
        "img-src 'self' media: data: blob: https://github.com https://*.githubusercontent.com",
        "media-src 'self' media: data: blob:",
        "font-src 'self' data:",
        `connect-src 'self' media:${dev ? " ws: http://localhost:*" : ""}`,
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-src 'none'",
        "form-action 'none'",
      ].join("; ")
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: policy },
          injectTo: "head-prepend",
        },
      ]
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    contentSecurityPolicy(),
    react(),
    babel({
      plugins: [
        [
          "babel-plugin-react-compiler",
          {
            target: "19",
          },
        ],
      ],
    }),
    tailwindcss(),
    electron([
      {
        entry: "src/main/index.ts",
        onstart(options) {
          options.startup()
        },
        vite: {
          build: {
            outDir: "dist-electron/main",
            rollupOptions: {
              input: {
                index: "src/main/index.ts",
                "ai-worker": "src/main/workers/ai-worker.ts",
                "heif-worker": "src/main/workers/heif-worker.ts",
                "duplicate-worker": "src/main/workers/duplicate-worker.ts",
              },
              external: [
                "better-sqlite3",
                "sharp",
                "heic-decode",
                "ffmpeg-static",
                "ffprobe-static",
                "trash",
                "onnxruntime-node",
                "@huggingface/transformers",
              ],
              output: {
                entryFileNames: "[name].js",
              },
            },
          },
        },
      },
      {
        entry: "src/preload/index.ts",
        onstart(options) {
          options.reload()
        },
        vite: {
          build: {
            outDir: "dist-electron/preload",
            lib: {
              entry: "src/preload/index.ts",
              formats: ["cjs"],
              fileName: () => "index.js",
            },
          },
        },
      },
    ]),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    chunkSizeWarningLimit: 2500,
    rolldownOptions: {
      checks: {
        pluginTimings: false,
      },
    },
  },
})

