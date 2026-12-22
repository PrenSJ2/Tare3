/** The YAML block at the top of a `SKILL.md` or an agent file, read as `frontmatter.py` reads it. */
import * as Yaml from "yaml";

export interface Frontmatter {
  readonly name: string;
  readonly description: string;
}

export type Parsed =
  | { readonly frontmatter: Frontmatter; readonly error: null }
  | { readonly frontmatter: null; readonly error: string };

/** Python's `str.splitlines` boundaries. */
const LINE_BREAK = /\r\n|[\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029]/;

const failed = (error: string): Parsed => ({ frontmatter: null, error });

/**
 * PyYAML names the error by the stage that raised it. `yaml` reports a code instead, so this is
 * the nearest stage; the text is shown to the developer and nothing branches on it.
 */
const pyYamlErrorName = (code: string) => {
  if (code === "MULTIPLE_DOCS" || code === "BAD_ALIAS") return "ComposerError";
  if (code === "TAG_RESOLVE_FAILED") return "ConstructorError";
  if (
    code === "MISSING_CHAR" ||
    code === "UNEXPECTED_TOKEN" ||
    code === "BLOCK_IN_FLOW" ||
    code === "BAD_PROP_ORDER"
  ) {
    return "ParserError";
  }
  return "ScannerError";
};

/** `frontmatter.parse`: YAML 1.1 as PyYAML's `safe_load`, so `yes` and `no` are booleans. */
export function parse(text: string): Parsed {
  if (!text.startsWith("---")) return failed("no frontmatter block");
  const lines = text.split(LINE_BREAK);
  const closing = lines.findIndex((line, index) => {
    const trimmed = line.trim();
    return index > 0 && (trimmed === "---" || trimmed === "...");
  });
  if (closing === -1) return failed("frontmatter block is not closed");

  const source = lines.slice(1, closing).join("\n");
  const document = Yaml.parseDocument(source, {
    version: "1.1",
    uniqueKeys: false,
    logLevel: "silent",
  });
  const problem = document.errors[0];
  if (problem) return failed(`frontmatter is not valid YAML: ${pyYamlErrorName(problem.code)}`);
  let data: unknown;
  try {
    data = document.toJS();
  } catch {
    return failed("frontmatter is not valid YAML: ConstructorError");
  }
  if (data === null || data === undefined) data = {};
  if (typeof data !== "object" || Array.isArray(data) || data instanceof Date) {
    return failed("frontmatter is not a mapping");
  }
  const { name, description } = data as Record<string, unknown>;
  const field = (key: string, value: unknown) =>
    typeof value === "string"
      ? value.slice(0, value.length - unwrittenBreak(document, key, source))
      : "";
  return {
    frontmatter: { name: field("name", name), description: field("description", description) },
    error: null,
  };
}

/**
 * A `>` or `|` block that ends the frontmatter has no line break after it, the closing `---`
 * being cut off first. PyYAML keeps only a break that is written; `yaml` adds one regardless.
 */
function unwrittenBreak(document: Yaml.Document, key: string, source: string) {
  const node = Yaml.isMap(document.contents) ? document.contents.get(key, true) : undefined;
  return Yaml.isScalar(node) &&
    (node.type === "BLOCK_FOLDED" || node.type === "BLOCK_LITERAL") &&
    node.range?.[1] === source.length &&
    !source.endsWith("\n") &&
    typeof node.value === "string" &&
    node.value.endsWith("\n")
    ? 1
    : 0;
}

/** `paths.est_tokens`: Python's `len` counts code points, not UTF-16 units. */
export function estTokens(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return Math.floor(count / 4);
}

const UTF8 = new TextDecoder("utf-8", { ignoreBOM: true });

/** Python's `decode("utf-8", errors="replace")`: never throws, and keeps a leading BOM. */
export const decodeUtf8 = (bytes: Uint8Array) => UTF8.decode(bytes);
