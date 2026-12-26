import { type M, mSource } from "gt-react-native";
import { markdownMathRanges } from "@t3tools/shared/markdownMath";
import { createAssistantTextSelector } from "@t3tools/shared/assistantCitations";
import {
  splitCodexArtifactTemplateMarkdown,
  renderCodexInlineDirectivesAsMarkdown,
} from "@t3tools/shared/codexMarkdownDirectives";
import { splitMarkdownDetails } from "./markdownDetails";
import {
  markdownReferenceDefinitions,
  parseMarkdownDocument,
  withReferenceDefinitions,
  type MarkdownNode,
} from "./markdownDocument";

function renderedText(node: MarkdownNode, restoreMath: (value: string) => string): string {
  if (
    node.type === "definition" ||
    node.type === "image" ||
    node.type === "imageReference" ||
    node.type === "html" ||
    (node.type === "code" && node.lang === "mermaid")
  )
    return "";
  if ("value" in node) return restoreMath(node.value);
  if ("children" in node) {
    const inline =
      node.type === "paragraph" ||
      node.type === "heading" ||
      node.type === "link" ||
      node.type === "linkReference" ||
      node.type === "emphasis" ||
      node.type === "strong" ||
      node.type === "delete" ||
      node.type === "tableCell";
    return node.children
      .map((child) => renderedText(child, restoreMath))
      .filter((text) => text.length > 0)
      .join(inline ? "" : "\n");
  }
  return node.type === "break" ? "\n" : "";
}

function citationText(markdown: string): string {
  const formulas = markdownMathRanges(markdown);
  let marker = "\ue000t3math";
  while (markdown.includes(marker)) marker += "_";
  const tokens = formulas.map((_, index) => `${marker}${index}\ue001`);
  let cursor = 0;
  let prose = "";
  for (const [index, formula] of formulas.entries()) {
    prose += markdown.slice(cursor, formula.start) + tokens[index];
    cursor = formula.end;
  }
  prose += markdown.slice(cursor);
  return renderedText(parseMarkdownDocument(prose), (value) =>
    value.replace(new RegExp(`${marker}(\\d+)\ue001`, "g"), (_, index: string) => {
      const formula = formulas[Number(index)]!;
      const tex = formula.tex.trim();
      return formula.display ? `\\[\n${tex}\n\\]` : `\\(${tex}\\)`;
    }),
  );
}

function citationSegments(
  markdown: string,
  path = "",
  definitions = markdownReferenceDefinitions(markdown),
  m: M,
): Array<{ path: string; text: string }> {
  return splitMarkdownDetails(markdown, m).flatMap((block, index) => {
    if (block.kind === "details")
      return citationSegments(block.body, `${path}${index}/`, definitions, m);
    return splitCodexArtifactTemplateMarkdown(block.markdown).flatMap((segment, segmentIndex) =>
      segment.kind === "markdown"
        ? [
            {
              path: `${path}${index}:${segmentIndex}`,
              text: citationText(
                renderCodexInlineDirectivesAsMarkdown(
                  withReferenceDefinitions(segment.markdown, definitions),
                ),
              ),
            },
          ]
        : [],
    );
  });
}

function occurrences(text: string, quote: string): number[] {
  const result: number[] = [];
  for (let index = text.indexOf(quote); index !== -1; index = text.indexOf(quote, index + 1))
    result.push(index);
  return result;
}

const normalize = (value: string) => value.replace(/\s+/g, " ");

function shownSegments(markdown: string, m: M) {
  return citationSegments(markdown, undefined, undefined, m).filter(
    (segment) => segment.text.trim().length > 0,
  );
}

const joinedText = (segments: ReadonlyArray<{ readonly text: string }>) =>
  normalize(segments.map((entry) => entry.text).join("\n"));

/**
 * `path` is the selected view's place in `markdown`, or in `section.markdown` when the reply is
 * shown as an outline: one section of `markdown`, which follows `section.before` in it.
 */
export function collectMobileAssistantTextSelectors(
  markdown: string,
  path: string,
  text: string,
  m: M = mSource,
  section?: { readonly markdown: string; readonly before: string },
) {
  if (!text.trim()) return [];
  const quote = normalize(text);
  const fullText = joinedText(shownSegments(markdown, m));
  const segments = shownSegments(section?.markdown ?? markdown, m);
  const segmentIndex = segments.findIndex((segment) => segment.path === path);
  const segment = segments[segmentIndex];
  if (!segment) return [];
  let offset =
    joinedText(segments.slice(0, segmentIndex + 1)).length - normalize(segment.text).length;
  if (section) {
    const before = joinedText(shownSegments(section.before, m)).length;
    const sectionStart = fullText.indexOf(joinedText(segments), before);
    // Offsets count the whole reply, so a section that reads differently alone cannot be cited.
    if (sectionStart === -1 || sectionStart > before + 1) return [];
    offset += sectionStart;
  }
  const matches = occurrences(fullText, quote);
  const localMatches = occurrences(normalize(segment.text), quote);
  if (localMatches.length > 20) return [];
  return localMatches.flatMap((localStart) => {
    const start = offset + localStart;
    const index = matches.indexOf(start);
    if (index === -1) return [];
    const selector = createAssistantTextSelector(fullText, start, start + quote.length);
    return selector ? [{ selector: { ...selector, text }, index, count: matches.length }] : [];
  });
}
