/** Small pieces of Python behaviour the port has to reproduce exactly. */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** `json.loads`, with undefined for text that is not JSON. */
export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Python truthiness of a value read from JSON: `[]` and `{}` are false there, true in JS. */
export const truthy = (value: unknown) => {
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return Boolean(value);
};

/** `repr(str)` for the text tare puts in messages: quote choice and the common escapes. */
export const repr = (text: string) => {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  const body = text
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t")
    .replaceAll(quote, `\\${quote}`);
  return `${quote}${body}${quote}`;
};

/** `json.dumps(value)`: `", "` and `": "` separators, keys in given order, non-ASCII escaped. */
export const jsonAscii = (value: Record<string, string>) =>
  `{${Object.entries(value)
    .map(([key, item]) => `${JSON.stringify(key)}: ${JSON.stringify(item)}`)
    .join(", ")}}`.replace(
    /[\u007f-\uffff]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** Python's ordering of `Path` objects: component by component, not as one string. */
export const compareParts = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => {
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index++) {
    const left = a[index]!;
    const right = b[index]!;
    if (left !== right) return left < right ? -1 : 1;
  }
  return a.length - b.length;
};

const escapeNonAscii = (text: string) =>
  text.replace(
    // `ensure_ascii` escapes everything outside space to tilde; JSON.stringify leaves DEL as it is.
    /[\u007f-\uffff]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/**
 * `json.dumps(value, indent=2, sort_keys=True)`: keys sorted as strings at every depth and
 * non-ASCII escaped. Written out by hand because a JS object lists number-like keys first.
 */
export const jsonSortedIndented = (value: unknown, depth = 0): string => {
  const pad = "  ".repeat(depth + 1);
  const close = `\n${"  ".repeat(depth)}`;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((item) => pad + jsonSortedIndented(item, depth + 1)).join(",\n")}${close}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).toSorted();
    if (keys.length === 0) return "{}";
    return `{\n${keys
      .map(
        (key) =>
          `${pad}${escapeNonAscii(JSON.stringify(key))}: ${jsonSortedIndented(value[key], depth + 1)}`,
      )
      .join(",\n")}${close}}`;
  }
  return escapeNonAscii(JSON.stringify(value) ?? "null");
};

/** `Path.stem` and `Path.suffix`: a leading or trailing dot is not a suffix. */
export const splitSuffix = (name: string) => {
  const at = name.lastIndexOf(".");
  return at > 0 && at < name.length - 1
    ? { stem: name.slice(0, at), suffix: name.slice(at) }
    : { stem: name, suffix: "" };
};
