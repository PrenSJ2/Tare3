export interface LibrarySearch {
  readonly env?: string | undefined;
  readonly filter?: string | undefined;
  readonly q?: string | undefined;
  readonly item?: string | undefined;
  /** What a link from outside the page opens on it: the search box, or one of its dialogs. */
  readonly open?: LibraryOpen | undefined;
  /** Memory drawn as a map, or counted per project; absent for the list. */
  readonly view?: "map" | "coverage" | undefined;
  /** The Skills list's order; absent for what needs attention first. */
  readonly order?: string | undefined;
}

const OPENS = ["search", "remember", "repeats"] as const;
export type LibraryOpen = (typeof OPENS)[number];

const PARAM_MAX = 300;

const param = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.slice(0, PARAM_MAX) : undefined;

export const librarySearchFromUrl = (raw: Record<string, unknown>): LibrarySearch => ({
  env: param(raw.env),
  filter: param(raw.filter),
  q: param(raw.q),
  item: param(raw.item),
  open: OPENS.find((open) => open === raw.open),
  view: raw.view === "map" || raw.view === "coverage" ? raw.view : undefined,
  order: param(raw.order),
});
