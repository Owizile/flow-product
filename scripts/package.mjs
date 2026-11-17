import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVSIX } from "@vscode/vsce";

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
