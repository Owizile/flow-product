import { applyLocalization, resolveLanguage } from "../shared/localization";

export const interfaceLanguage = resolveLanguage(document.documentElement.lang);
applyLocalization(interfaceLanguage);
export { localize } from "../shared/localization";
