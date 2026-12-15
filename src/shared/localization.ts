import { z } from "zod";
import russian from "../../l10n/bundle.l10n.ru.json";

export const LanguagePreferenceSchema = z.enum(["en", "ru"]);
export type LanguagePreference = z.infer<typeof LanguagePreferenceSchema>;

let translations: Readonly<Record<string, string>> = {};

export function resolveLanguage(preference: unknown): LanguagePreference {
  const parsed = LanguagePreferenceSchema.safeParse(preference);
  return parsed.success ? parsed.data : "en";
}

export function applyLocalization(language: LanguagePreference): void {
  translations = language === "ru" ? russian : {};
}

export function localize(message: string, ...args: unknown[]): string {
  const translated = Object.hasOwn(translations, message) ? translations[message] : message;
  return translated.replace(/\{(\d+)\}/g, (placeholder, key: string) => {
    const index = Number(key);
    return index < args.length ? String(args[index]) : placeholder;
  });
}
