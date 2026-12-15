import { localize } from "./localization";
import type { UiFontFamily } from "../shared/typography";

export const UI_FONT_FAMILIES: Record<
  UiFontFamily,
  { label: string; css: string }
> = {
  sans: { label: localize("Arial · sans serif"), css: "Arial, sans-serif" },
  serif: { label: localize("Georgia · serif"), css: "Georgia, serif" },
  mono: { label: localize("Consolas · monospace"), css: "Consolas, monospace" },
};
