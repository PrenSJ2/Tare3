/** A long reply cut into sections that a client folds down to one line each. */
export interface ReplySection {
  /** The section's own markdown, shown when it is open. */
  readonly markdown: string;
  /** Inline markdown shown while folded; null when the section is too short to fold. */
  readonly summary: string | null;
}

const MIN_REPLY_CHARS = 1500;
const MIN_FOLDED_SECTIONS = 3;
const MIN_HIDDEN_CHARS = 800;
const MIN_HIDDEN_SECTION_CHARS = 60;
// A line has to carry its point: a short lead such as "One correction." takes the next sentence too.
const MIN_SUMMARY_CHARS = 60;
const MAX_SUMMARY_CHARS = 200;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const NOT_A_PARAGRAPH =
  /^(?:\s{4,}|\t| {0,3}(?:[-*+]\s|\d+[.)]\s|>|\||<|\$\$|!\[|(?:\*{3,}|-{3,}|_{3,})\s*$))/;
// Sections render apart, so a definition would not reach the section that uses it.
const LINK_DEFINITION = /^ {0,3}\[[^\]\n]+\]:\s/m;

function splitBlocks(text: string): Array<string> {
  const blocks: Array<string> = [];
  let lines: Array<string> = [];
  let fence: string | null = null;
  let detailsDepth = 0;
  const flush = () => {
    if (lines.length > 0) blocks.push(lines.join("\n"));
    lines = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const marker = FENCE.exec(line)?.[1];
    if (fence !== null) {
      lines.push(line);
      if (marker?.startsWith(fence) && line.trim() === marker) fence = null;
      continue;
    }
    if (marker !== undefined) {
      fence = marker;
      lines.push(line);
      continue;
    }
    detailsDepth += (line.match(/<details[\s>]/gi) ?? []).length;
    detailsDepth = Math.max(0, detailsDepth - (line.match(/<\/details>/gi) ?? []).length);
    if (line.trim() === "" && detailsDepth === 0) flush();
    else lines.push(line);
  }
  flush();
  return blocks;
}

/** Where the opening sentences end, never inside a code span or a link. */
function summaryEnd(text: string): { readonly end: number; readonly cut: boolean } {
  let codeTicks = 0;
  let brackets = 0;
  let inUrl = false;
  let lastSpace = -1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "`") {
      let run = 1;
      while (text[index + run] === "`") run += 1;
      if (codeTicks === 0) codeTicks = run;
      else if (codeTicks === run) codeTicks = 0;
      index += run - 1;
      continue;
    }
    if (codeTicks > 0) continue;
    if (inUrl) {
      if (char === ")") inUrl = false;
      continue;
    }
    if (char === "[") brackets += 1;
    else if (char === "]" && brackets > 0) {
      brackets -= 1;
      if (text[index + 1] === "(") inUrl = true;
    }
    if (brackets > 0) continue;
    if (/\s/.test(char)) {
      if (index > MAX_SUMMARY_CHARS && lastSpace > 0) return { end: lastSpace, cut: true };
      lastSpace = index;
      continue;
    }
    if ("。！？".includes(char)) {
      if (index + 1 >= MIN_SUMMARY_CHARS) return { end: index + 1, cut: false };
      continue;
    }
    // A colon introduces the point; cutting there leaves a line that says nothing.
    if (!".?!".includes(char)) continue;
    let after = index + 1;
    while (after < text.length && "*_\"')”’".includes(text[after]!)) after += 1;
    const next = /^\s+(\S)/.exec(text.slice(after))?.[1];
    if (after < text.length && next === undefined) continue;
    if (next !== undefined && /\p{Ll}/u.test(next)) continue;
    if (after < MIN_SUMMARY_CHARS) continue;
    if (after > MAX_SUMMARY_CHARS && lastSpace > 0) return { end: lastSpace, cut: true };
    return { end: after, cut: false };
  }
  return text.length > MAX_SUMMARY_CHARS && lastSpace > 0
    ? { end: lastSpace, cut: true }
    : { end: text.length, cut: false };
}

function paragraphSummary(paragraph: string): string {
  const text = paragraph.replace(/\s*\n\s*/g, " ").trim();
  const { end, cut } = summaryEnd(text);
  let summary = text.slice(0, end).trimEnd();
  if (cut) summary += "…";
  if ((summary.match(/\*\*/g) ?? []).length % 2 === 1) summary += "**";
  return summary;
}

function section(blocks: ReadonlyArray<string>, summary: string | null): ReplySection {
  const markdown = blocks.join("\n\n");
  const hidden = summary === null ? 0 : markdown.length - summary.length;
  return { markdown, summary: hidden >= MIN_HIDDEN_SECTION_CHARS ? summary : null };
}

function paragraphSections(blocks: ReadonlyArray<string>): Array<ReplySection> {
  const sections: Array<ReplySection> = [];
  let current: Array<string> = [];
  let summary: string | null = null;
  const flush = () => {
    if (current.length > 0) sections.push(section(current, summary));
    current = [];
    summary = null;
  };
  for (const block of blocks) {
    if (!NOT_A_PARAGRAPH.test(block) && !FENCE.test(block)) {
      flush();
      summary = paragraphSummary(block);
    }
    current.push(block);
  }
  flush();
  return sections;
}

/**
 * Sections to fold a long reply into, or null when it reads fine whole. Headings
 * mark the sections when the reply has them; otherwise each paragraph leads one.
 */
export function outlineReply(text: string): ReadonlyArray<ReplySection> | null {
  if (text.length < MIN_REPLY_CHARS || text.includes("★ Insight") || LINK_DEFINITION.test(text))
    return null;
  const blocks = splitBlocks(text);
  const headings = blocks.map((block) => HEADING.exec(block.split("\n", 1)[0]!));
  const levels = headings.flatMap((heading) => heading?.[1]?.length ?? []);
  const topLevel = levels.length >= 2 ? Math.min(...levels) : 0;

  const sections: Array<ReplySection> = [];
  let start = 0;
  let title: string | null = null;
  const flush = (end: number) => {
    const slice = blocks.slice(start, end);
    if (slice.length === 0) return;
    if (title === null) sections.push(...paragraphSections(slice));
    else sections.push(section(slice, `**${title.replaceAll("**", "")}**`));
  };
  headings.forEach((heading, index) => {
    if (topLevel === 0 || heading?.[1]?.length !== topLevel) return;
    flush(index);
    start = index;
    title = heading[2] ?? "";
  });
  flush(blocks.length);

  const folded = sections.filter((entry) => entry.summary !== null);
  const hidden = folded.reduce(
    (total, entry) => total + entry.markdown.length - (entry.summary?.length ?? 0),
    0,
  );
  return folded.length >= MIN_FOLDED_SECTIONS && hidden >= MIN_HIDDEN_CHARS ? sections : null;
}

/** How the reader left one reply: whole, or folded with some sections open. */
export interface ReplyOutlineView {
  readonly full: boolean;
  readonly open: ReadonlySet<number>;
}

const FOLDED: ReplyOutlineView = { full: false, open: new Set() };
// Timeline rows unmount as they scroll away; this keeps what the reader opened for the session.
const views = new Map<string, ReplyOutlineView>();

export const replyOutlineView = (messageId: string): ReplyOutlineView =>
  views.get(messageId) ?? FOLDED;

export function toggleReplySection(
  messageId: string,
  view: ReplyOutlineView,
  index: number,
): ReplyOutlineView {
  const open = new Set(view.open);
  if (!open.delete(index)) open.add(index);
  const next = { full: view.full, open };
  views.set(messageId, next);
  return next;
}

export function setReplyShownWhole(
  messageId: string,
  view: ReplyOutlineView,
  full: boolean,
): ReplyOutlineView {
  const next = { full, open: view.open };
  views.set(messageId, next);
  return next;
}
