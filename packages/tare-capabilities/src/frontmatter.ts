/** The YAML block at the top of a `SKILL.md` or an agent file, read as `frontmatter.py` reads it. */
import * as Yaml from "yaml";

import { isRecord } from "./python.ts";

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

/**
 * PyYAML's reader takes printable characters only. U+FFFD is one, so a file with invalid bytes
 * still reads.
 */
const UNPRINTABLE = /[^\t\n\r\u0020-\u007e\u0085\u00a0-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u;

/**
 * PyYAML takes a tab only inside quotes, a `|` or `>` block or a comment; anywhere else it is
 * "a character that cannot start any token". `yaml` reads a tab as a space.
 */
function hasBareTab(source: string) {
  if (!source.includes("\t")) return false;
  let afterBlockHeader = false;
  let content: "plain" | "block" | null = null;
  for (const token of new Yaml.Lexer().lex(source)) {
    if (content !== null) {
      if (content === "plain" && token.includes("\t")) return true;
      content = null;
      continue;
    }
    const type = Yaml.CST.tokenType(token);
    if (type === "block-scalar-header") {
      afterBlockHeader = true;
    } else if (type === "scalar") {
      // The marker the lexer puts before a bare scalar or a block's body, which comes next.
      content = afterBlockHeader ? "block" : "plain";
      afterBlockHeader = false;
    } else if (type === "space" && token.includes("\t")) {
      return true;
    }
  }
  return false;
}

/**
 * What PyYAML's `SafeLoader` reads as something other than text when it is written bare: its
 * bool, float, int, null and timestamp resolvers. `yaml` differs at the edges: there `y` and `n`
 * are booleans and `1e3` is a number, and here they are text.
 */
const PY_NOT_TEXT = new RegExp(
  `^(?:${[
    "yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF",
    "[-+]?[0-9][0-9_]*\\.[0-9_]*(?:[eE][-+][0-9]+)?|\\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?",
    "[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN)",
    "[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[0-9a-fA-F_]+",
    "[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+",
    "~|null|Null|NULL|",
    "[0-9]{4}-[0-9]{2}-[0-9]{2}",
    "[0-9]{4}-[0-9][0-9]?-[0-9][0-9]?(?:[Tt]|[ \\t]+)[0-9][0-9]?:[0-9]{2}:[0-9]{2}(?:\\.[0-9]*)?(?:[ \\t]*(?:Z|[-+][0-9][0-9]?(?::[0-9]{2})?))?",
  ].join("|")})$`,
);

/** The value node of a top-level key; the last one when the key is written twice, as in a dict. */
const valueNode = (document: Yaml.Document, key: string) =>
  Yaml.isMap(document.contents)
    ? document.contents.items.findLast((pair) => Yaml.isScalar(pair.key) && pair.key.value === key)
        ?.value
    : undefined;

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
  if (UNPRINTABLE.test(source)) return failed("frontmatter is not valid YAML: ReaderError");
  const document = Yaml.parseDocument(source, {
    version: "1.1",
    uniqueKeys: false,
    logLevel: "silent",
  });
  const problem = document.errors[0];
  if (problem) return failed(`frontmatter is not valid YAML: ${pyYamlErrorName(problem.code)}`);
  if (hasBareTab(source)) return failed("frontmatter is not valid YAML: ScannerError");
  // A tag PyYAML's safe loader has no constructor for; `yaml` only warns and reads the value.
  if (document.warnings.some((warning) => warning.code === "TAG_RESOLVE_FAILED")) {
    return failed("frontmatter is not valid YAML: ConstructorError");
  }
  let data: unknown;
  try {
    data = document.toJS();
  } catch {
    return failed("frontmatter is not valid YAML: ConstructorError");
  }
  const values = data ?? {};
  if (!isRecord(values) || values instanceof Date) return failed("frontmatter is not a mapping");
  const field = (key: string) => {
    const node = valueNode(document, key);
    if (Yaml.isScalar(node) && node.type === "PLAIN" && node.tag === undefined) {
      const written = node.source ?? "";
      return PY_NOT_TEXT.test(written) ? "" : written;
    }
    const value = values[key];
    return typeof value === "string"
      ? value.slice(0, value.length - unwrittenBreak(node, source))
      : "";
  };
  return { frontmatter: { name: field("name"), description: field("description") }, error: null };
}

/**
 * A `>` or `|` block that ends the frontmatter has no line break after it, the closing `---`
 * being cut off first. PyYAML keeps only a break that is written; `yaml` adds one regardless.
 */
function unwrittenBreak(node: unknown, source: string) {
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
