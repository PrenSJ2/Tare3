/**
 * The parts of Python the supervisor's rules lean on, so a rule ported from `swarm` reads the
 * same text the same way: `re` on `str` (Unicode word characters, `.` stopping only at `\n`),
 * slices and lengths in code points, `repr`, `str`, `json.dumps` and `shlex.split`.
 */
import { pythonJson } from "@t3tools/tare-library/format";

const WORD = String.raw`\p{L}\p{N}_`;
const SPACE = String.raw` \t\n\r\f\v\x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
const BOUNDARY = `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;

/** A Python `re` pattern as the JavaScript source that matches the same text (always with `u`). */
export function translatePattern(source: string, options: { readonly dotAll?: boolean } = {}) {
  let out = "";
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === "\\") {
      const next = source[++i] ?? "";
      if (next === "w") out += inClass ? WORD : `[${WORD}]`;
      else if (next === "d") out += String.raw`\p{Nd}`;
      else if (next === "s") out += inClass ? SPACE : `[${SPACE}]`;
      else if (next === "S" && !inClass) out += `[^${SPACE}]`;
      else if (next === "b" && !inClass) out += BOUNDARY;
      else out += `\\${next}`;
    } else if (inClass) {
      if (ch === "]") inClass = false;
      out += ch;
    } else if (ch === "[") {
      inClass = true;
      out += ch;
    } else if (ch === ".") {
      out += options.dotAll ? String.raw`[\s\S]` : String.raw`[^\n]`;
    } else if (ch === "$") {
      out += String.raw`(?=\n?$)`;
    } else {
      out += ch;
    }
  }
  return out;
}

/** `re.compile(source, flags)`, for `search`; `g` gives `finditer`. */
export const pythonRegex = (
  source: string,
  options: { readonly ignoreCase?: boolean; readonly global?: boolean } = {},
) =>
  new RegExp(
    translatePattern(source),
    `u${options.ignoreCase ? "i" : ""}${options.global ? "g" : ""}`,
  );

/** `re.fullmatch(source, text)`. */
export const pythonFullMatch = (source: string) =>
  new RegExp(`^(?:${translatePattern(source)})$`, "u");

const SURROGATE = /[\uD800-\uDFFF]/;

/** `len(text)`: code points, where JavaScript counts an emoji twice. */
export const len = (text: string) => (SURROGATE.test(text) ? Array.from(text).length : text.length);

/** `text[:count]`. */
export const head = (text: string, count: number) =>
  SURROGATE.test(text) ? Array.from(text).slice(0, count).join("") : text.slice(0, count);

/** `text[-count:]`. */
export const tail = (text: string, count: number) =>
  count <= 0
    ? text
    : SURROGATE.test(text)
      ? Array.from(text).slice(-count).join("")
      : text.slice(-count);

/** `text.strip()`. */
export const strip = (text: string) =>
  text.replace(new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, "gu"), "");

/** `" ".join(text.split())`. */
export const collapse = (text: string) =>
  text
    .split(new RegExp(`[${SPACE}]+`, "u"))
    .filter(Boolean)
    .join(" ");

/** Python's truth of a decoded JSON value: `value or default` keeps it only when this holds. */
export const truthy = (value: unknown) =>
  !(
    value === null ||
    value === undefined ||
    value === false ||
    value === 0 ||
    value === "" ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)
  );

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;

/** `repr(text)`: the quotes and escapes Python shows a string with. */
export function pythonRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === quote || ch === "\\") out += `\\${ch}`;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === " " || !UNPRINTABLE.test(ch)) out += ch;
    else if (code <= 0xff) out += `\\x${code.toString(16).padStart(2, "0")}`;
    else if (code <= 0xffff) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += `\\U${code.toString(16).padStart(8, "0")}`;
  }
  return out + quote;
}

// Python escapes everything outside space to `~`, so DEL goes too, which `JSON.stringify` leaves.
const escapeAscii = (json: string) =>
  json.replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** `json.dumps(value)`: Python's separators, everything outside ASCII escaped. */
export const pythonJsonAscii = (value: unknown) => escapeAscii(pythonJson(value));

/** `json.dumps(value, indent=1)`, keys in the order they are held. */
export const pythonJsonIndent = (value: unknown) => escapeAscii(JSON.stringify(value, null, 1));

/** `str(value)` of something `json.loads` returned. */
export function pythonStr(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return `[${value.map(pythonReprOf).join(", ")}]`;
  if (isRecord(value)) {
    return `{${Object.entries(value)
      .map(([key, item]) => `${pythonRepr(key)}: ${pythonReprOf(item)}`)
      .join(", ")}}`;
  }
  return String(value);
}

const pythonReprOf = (value: unknown): string =>
  typeof value === "string" ? pythonRepr(value) : pythonStr(value);

const unquoted = (text: string) => collapse(text).split(" ").filter(Boolean);

/** `shlex.split(text)` (POSIX), falling back to `text.split()` where Python raises. */
export function shellWords(text: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else word = (word ?? "") + ch;
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\"))
        word = (word ?? "") + text[++i];
      else word = (word ?? "") + ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      word ??= "";
    } else if (ch === "\\") {
      if (i + 1 === text.length) return unquoted(text);
      word = (word ?? "") + text[++i];
    } else if (" \t\r\n".includes(ch)) {
      if (word !== null) words.push(word);
      word = null;
    } else {
      word = (word ?? "") + ch;
    }
  }
  if (quote !== null) return unquoted(text);
  if (word !== null) words.push(word);
  return words;
}
