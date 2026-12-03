import react from "@vitejs/plugin-react";
import { defineConfig, type HtmlTagDescriptor, type Plugin } from "vite";

// main.tsx holds the first render until these four faces are in, so the
// page head asks for them: they download beside the script, not after the
// stylesheet that names them. Only the Latin subset, which the copy uses.
const FIRST_FACES: readonly RegExp[] = [
  /big-shoulders-display-latin-800-normal-[^/]*\.woff2$/,
  /caveat-brush-latin-400-normal-[^/]*\.woff2$/,
  /atkinson-hyperlegible-latin-400-normal-[^/]*\.woff2$/,
  /martian-mono-latin-500-normal-[^/]*\.woff2$/,
];

function preloadFirstFaces(): Plugin {
  return {
    name: "lich-preload-first-faces",
    // The dev server has no bundle to name the hashed files.
    apply: "build",
    transformIndexHtml(_html, ctx): HtmlTagDescriptor[] {
      const files = Object.keys(ctx.bundle ?? {});
      return FIRST_FACES.flatMap((face) => files.filter((file) => face.test(file))).map((file) => ({
        tag: "link",
        attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: "", href: `/${file}` },
        injectTo: "head",
      }));
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadFirstFaces()],
  // The deployment's commit. A scan kept on the device is reused only by the build that made it,
  // so a scanner change never shows old advice from a saved scan.
  define: { __LICH_BUILD__: JSON.stringify(process.env["VERCEL_GIT_COMMIT_SHA"] ?? "local") },
  // The API runs under `vercel dev`, so the dev server hands /api to it.
  server: { proxy: { "/api": "http://localhost:3000" } },
  // The preview has no API, so an /api call gets the page, not a 502 in the console.
  preview: { port: 4173, strictPort: true, proxy: {} },
  build: {
    // The engine chunk carries three.js and is larger than Vite's default limit.
    chunkSizeWarningLimit: 800,
    // Vite drops licence comments when it minifies. GSAP's licence forbids
    // removing its notice, so the bundle keeps every /*! and @license comment.
    rolldownOptions: { output: { comments: { legal: true } } },
  },
});
