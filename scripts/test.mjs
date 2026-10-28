import { build } from "esbuild";
import { readdir, mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
await mkdir(".test", { recursive: true });
const entries = (await readdir("tests"))
  .filter((n) => n.endsWith(".test.ts"))
  .map((n) => `tests/${n}`);
await build({
  entryPoints: entries,
  bundle: true,
  platform: "node",
  external: ["vscode"],
  target: "node20",
  format: "cjs",
  outdir: ".test",
  outExtension: { ".js": ".cjs" },
});
const result = spawnSync(
  process.execPath,
  [
    "--test",
    ...entries.map(
      (n) => `.test/${n.split("/").at(-1).replace(".ts", ".cjs")}`,
    ),
  ],
  { encoding: "utf8" },
);
process.stdout.write(result.stdout || "");
process.stderr.write(result.stderr || "");
await mkdir(".integration-probe", { recursive: true });
await writeFile(
  ".integration-probe/automated-tests.tap",
  (result.stdout || "") + (result.stderr || ""),
  "utf8",
);
process.exitCode = result.status ?? 1;
