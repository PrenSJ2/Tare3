/** Python string rules the learner's files depend on; each names the Python it mirrors. */

export type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** `str(value or "")` for what a model reply can hold: text, or a number written as one. */
export const text = (value: unknown) =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

/**
 * What Python counts as whitespace, for a character class. JavaScript's `\s` leaves out the
 * separators U+001C to U+001F and U+0085, and takes U+FEFF, which Python does not.
 */
export const SPACE = String.raw`\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;

const SPACES = new RegExp(`[${SPACE}]+`);
const LEADING = new RegExp(`^[${SPACE}]+`);
const TRAILING = new RegExp(`[${SPACE}]+$`);

/** `text.split()`. */
export const words = (value: string) => value.split(SPACES).filter(Boolean);

/** `text.lstrip()`. */
export const stripStart = (value: string) => value.replace(LEADING, "");

/** `text.strip()`. */
export const strip = (value: string) => stripStart(value).replace(TRAILING, "");

/** `" ".join(str(value or "").split())`. */
export const flat = (value: unknown) => words(text(value)).join(" ");

export const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export const objects = (value: unknown) => (Array.isArray(value) ? value.filter(isObject) : []);

/** `len(text)`: Python counts code points, not UTF-16 units. */
export const length = (value: string) => {
  let count = 0;
  for (const _ of value) count++;
  return count;
};

/** `text[:size]`. */
export const head = (value: string, size: number) =>
  value.length <= size ? value : Array.from(value).slice(0, size).join("");

/** `text[-size:]`. */
export const tail = (value: string, size: number) =>
  value.length <= size ? value : Array.from(value).slice(-size).join("");

/** `str.splitlines()`. */
export const splitLines = (value: string) => {
  const lines = value.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

export const stripNewlines = (value: string) => value.replace(/\n+$/, "");

/** `reflect._slug`: the cut can leave a trailing `-`, as the Python's does. */
export const slug = (value: unknown) =>
  head(
    text(value)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, ""),
    60,
  );

/** `reflect._title`: `str.capitalize()` lowers everything after the first character. */
export const title = (name: string) => {
  const spaced = name.replaceAll("-", " ");
  return spaced.slice(0, 1).toUpperCase() + spaced.slice(1).toLowerCase();
};

/** `json.dumps(value, indent=1)`: keys in the order given, ASCII-escaped, no trailing newline. */
export const pythonJsonIndent = (value: unknown) =>
  JSON.stringify(value, null, 1).replace(
    /[\u0080-\uffff]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** `datetime.fromisoformat`, a time without an offset taken as UTC. Null when it is no time. */
export const parseTime = (value: unknown) => {
  if (typeof value !== "string" || !value) return null;
  const iso = value.replace(" ", "T");
  const aware = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) || !iso.includes("T");
  const at = Date.parse(aware ? iso : `${iso}Z`);
  return Number.isNaN(at) ? null : at;
};

/** What a caught failure says, for the pass record. */
export const failureText = (error: unknown) =>
  error instanceof Error && error.message ? error.message : String(error);
