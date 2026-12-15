import { z } from "zod";
import russian from "../../l10n/bundle.l10n.ru.json";

export const LanguagePreferenceSchema = z.enum(["en", "ru", "auto"]);
export type LanguagePreference = z.infer<typeof LanguagePreferenceSchema>;

const localeId = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;
export const LocalizationSchema = z.object({
  preference: LanguagePreferenceSchema,
  locale: z.string().regex(localeId),
  bundle: z.record(z.string()).optional(),
});
export type Localization = z.infer<typeof LocalizationSchema>;

let translations: Readonly<Record<string, string>> = {};

export function resolveLocalization(
  preference: unknown,
  editorLanguage?: string,
  editorBundle?: Readonly<Record<string, string>>,
): Localization {
  const parsed = LanguagePreferenceSchema.safeParse(preference);
  const choice = parsed.success ? parsed.data : "en";
  if (choice !== "auto") return { preference: choice, locale: choice };

  const editorLocale = editorLanguage?.trim().replaceAll("_", "-");
  if (!editorLocale || !localeId.test(editorLocale))
    return { preference: choice, locale: "en" };

  const baseLanguage = editorLocale.split("-")[0].toLowerCase();
  const bundle = editorBundle && Object.keys(editorBundle).length ? editorBundle : undefined;
  const locale = ["en", "ru"].includes(baseLanguage) || bundle ? editorLocale : "en";
  return { preference: choice, locale, ...(bundle && { bundle }) };
}

export function applyLocalization(config: Localization): void {
  const language = config.locale.split("-")[0].toLowerCase();
  const builtIn = language === "ru" ? russian : {};
  translations = config.bundle ? { ...builtIn, ...config.bundle } : builtIn;
}

export function localize(message: string, ...args: unknown[]): string {
  const translated = Object.hasOwn(translations, message) ? translations[message] : message;
  return translated.replace(/\{(\d+)\}/g, (placeholder, key: string) => {
    const index = Number(key);
    return index < args.length ? String(args[index]) : placeholder;
  });
}
