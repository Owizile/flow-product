import { build } from "esbuild";
await build({
  entryPoints: ["src/runtime.ts"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile: "dist/runtime.cjs",
});
await build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  external: ["vscode"],
  outfile: "dist/extension.cjs",
  sourcemap: true,
});
await build({
  entryPoints: ["src/webview/main.tsx"],
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "iife",
  outfile: "dist/webview.js",
  sourcemap: true,
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
