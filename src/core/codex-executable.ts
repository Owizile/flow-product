import { promises as fs } from "node:fs";
import path from "node:path";

/** Prefer a configured executable, then PATH, then the native VS Code binary. */
export async function resolveCodexExecutable(
  configured: string,
  extensionPath?: string,
  searchPath = process.env.PATH ?? "",
): Promise<string> {
  const command = configured.trim() || "codex";
  if (command !== "codex" || process.platform !== "win32") return command;

  const exists = async (file: string) =>
    (await fs.stat(file).catch(() => undefined))?.isFile() === true;
  for (const entry of searchPath.split(path.delimiter)) {
    const directory = entry.trim().replace(/^"|"$/g, "");
    if (!path.isAbsolute(directory)) continue;
    const executable = path.join(directory, "codex.exe");
    if (await exists(executable)) return executable;
  }
  if (extensionPath) {
    const architectures =
      process.arch === "arm64" ? ["aarch64", "arm64", "x86_64"] : ["x86_64"];
    for (const architecture of architectures) {
      const executable = path.join(
        extensionPath,
        "bin",
        `windows-${architecture}`,
        "codex.exe",
      );
      if (await exists(executable)) return executable;
    }
  }
  return command;
}

export function codexCatalogError(error: unknown): string {
  const code = (error as { code?: string | number } | undefined)?.code;
  if (code === "ENOENT")
    return "Codex не найден. Укажите путь к исполняемому файлу в настройке flow.codexPath.";
  if (code === "EACCES" || code === "EPERM" || code === "EINVAL")
    return "Не удалось запустить Codex. Проверьте права на запуск и путь flow.codexPath. В Windows укажите codex.exe.";
  if (code === "ETIMEDOUT")
    return "Codex не ответил вовремя. Проверьте подключение и вход в Codex, затем откройте Flow заново.";
  if (code === -32601)
    return "Эта версия Codex не поддерживает получение списка моделей. Обновите Codex.";
  return "Codex не вернул список моделей. Проверьте, что в Codex выполнен вход и приложение обновлено.";
}
