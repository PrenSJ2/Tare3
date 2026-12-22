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
