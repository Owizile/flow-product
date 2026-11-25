import { z } from "zod";

export const UiFontFamilySchema = z.enum(["sans", "serif", "mono"]);
export type UiFontFamily = z.infer<typeof UiFontFamilySchema>;

export const MIN_UI_FONT_SIZE = 12;
export const MAX_UI_FONT_SIZE = 24;
export const UiFontSizeSchema = z
  .number()
  .int()
  .min(MIN_UI_FONT_SIZE)
  .max(MAX_UI_FONT_SIZE);

export const INTERFACE_FONT_SIZES = {
  compact: 12,
  comfortable: 14,
  large: 16,
} as const;
