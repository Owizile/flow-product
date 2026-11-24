declare module "js-yaml" {
  export const CORE_SCHEMA: object;
  export function load(input: string, options: { schema: object }): unknown;
}
