import { build } from "esbuild";

const channel = process.env.FLOW_BUILD_CHANNEL ?? "develop";
if (channel !== "develop" && channel !== "release") {
  throw new Error(`Unknown Flow build channel: ${channel}`);
}
console.log(`Flow build: ${channel}`);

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
  define: {
    "process.env.NODE_ENV": '"production"',
    __FLOW_BUILD_CHANNEL__: JSON.stringify(channel),
  },
});
