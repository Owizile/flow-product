import type { UiFontFamily } from "../shared/typography";

export const UI_FONT_FAMILIES: Record<
  UiFontFamily,
  { label: string; css: string }
> = {
  sans: { label: "Arial · без засечек", css: "Arial, sans-serif" },
  serif: { label: "Georgia · с засечками", css: "Georgia, serif" },
  mono: { label: "Consolas · моноширинный", css: "Consolas, monospace" },
};
