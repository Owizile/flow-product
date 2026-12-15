import {
  applyLocalization,
  LocalizationSchema,
  resolveLocalization,
  type Localization,
} from "../shared/localization";

function readLocalization(): Localization {
  const bootstrap = document.getElementById("flow-localization")?.textContent;
  if (bootstrap) {
    try {
      const parsed = LocalizationSchema.safeParse(JSON.parse(bootstrap));
      if (parsed.success) return parsed.data;
    } catch {
      // English is available even when bootstrap data cannot be read.
    }
  }
  return resolveLocalization("auto", document.documentElement.lang);
}

export const localization = readLocalization();
applyLocalization(localization);
export { localize } from "../shared/localization";
