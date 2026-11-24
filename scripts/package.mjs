import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVSIX } from "@vscode/vsce";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--release")) {
  throw new Error("Usage: npm run package [-- --release]");
}
process.env.FLOW_BUILD_CHANNEL = args[0] === "--release" ? "release" : "develop";

const root = fileURLToPath(new URL("../", import.meta.url));
const { name, version } = JSON.parse(
  await readFile(path.join(root, "package.json"), "utf8"),
);
const output = path.join(root, "builds");
await mkdir(output, { recursive: true });
await createVSIX({
  cwd: root,
  packagePath: path.join(output, `${name}-${version}.vsix`),
  changelogPath: "Changelog.md",
  dependencies: false,
  rewriteRelativeLinks: false,
  allowMissingRepository: true,
});
