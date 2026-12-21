export interface LibrarySearch {
  readonly env?: string | undefined;
  readonly filter?: string | undefined;
  readonly q?: string | undefined;
  readonly item?: string | undefined;
}

const PARAM_MAX = 300;

const param = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.slice(0, PARAM_MAX) : undefined;

export const librarySearchFromUrl = (raw: Record<string, unknown>): LibrarySearch => ({
  env: param(raw.env),
  filter: param(raw.filter),
  q: param(raw.q),
  item: param(raw.item),
});
