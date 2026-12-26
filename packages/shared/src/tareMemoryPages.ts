import type { TareMemoryEntry } from "@t3tools/contracts/tareLibrary";

export type TareMemoryPageKind = "project" | "tool" | "everywhere" | "you";

export interface TareMemoryPageLine {
  /** The entry the line states, and the only thing it states. */
  readonly name: string;
  readonly kind: TareMemoryEntry["kind"];
  readonly summary: string;
  readonly due: boolean;
  /** A preference's terms; empty for a finding. */
  readonly when: ReadonlyArray<string>;
  /** Entries it links to or is linked from, that are themselves on a page. */
  readonly seeAlso: ReadonlyArray<string>;
}

export interface TareMemoryPageSection {
  /** A tool on a project's page, the projects on a tool's page; null where there is none. */
  readonly heading: string | null;
  readonly lines: ReadonlyArray<TareMemoryPageLine>;
}

export interface TareMemoryPage {
  readonly key: string;
  readonly kind: TareMemoryPageKind;
  /** The project or tool; empty for the two pages that have neither. */
  readonly name: string;
  readonly count: number;
  readonly sections: ReadonlyArray<TareMemoryPageSection>;
}

type Entry = Pick<
  TareMemoryEntry,
  | "name"
  | "kind"
  | "path"
  | "summary"
  | "body"
  | "scope"
  | "projects"
  | "tools"
  | "appliesWhen"
  | "status"
  | "supersededBy"
  | "due"
  | "injected"
>;

const WIKILINK = /\[\[([a-z0-9-]+)\]\]/g;

const stemOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

const byText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export const tareMemoryPageKey = (kind: TareMemoryPageKind, name: string) =>
  kind === "project" || kind === "tool" ? `${kind}:${name}` : kind;

/**
 * tare's memory as pages to read: one per project, one per tool, one for what holds everywhere and
 * one for the developer's preferences. Only entries in force are on a page (active and not
 * replaced), and a page says nothing an entry does not: each line is one entry's own summary.
 */
export function compileTareMemoryPages(
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<TareMemoryPage> {
  const inForce = entries.filter(
    (entry) => entry.status === "active" && entry.supersededBy === null,
  );
  const named = new Map<string, string>();
  for (const entry of inForce) {
    named.set(entry.name, entry.name);
    named.set(stemOf(entry.path), entry.name);
  }
  const linked = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    const links = linked.get(from) ?? new Set<string>();
    links.add(to);
    linked.set(from, links);
  };
  for (const entry of inForce) {
    for (const match of entry.body.matchAll(WIKILINK)) {
      const target = named.get(match[1] ?? "");
      if (target === undefined || target === entry.name) continue;
      link(entry.name, target);
      link(target, entry.name);
    }
  }

  const page = (
    kind: TareMemoryPageKind,
    name: string,
    members: ReadonlyArray<Entry>,
    headingOf: (entry: Entry) => string | null,
  ): TareMemoryPage => {
    const sections = new Map<string | null, Entry[]>();
    for (const entry of members) {
      const heading = headingOf(entry);
      sections.set(heading, [...(sections.get(heading) ?? []), entry]);
    }
    return {
      key: tareMemoryPageKey(kind, name),
      kind,
      name,
      count: members.length,
      sections: [...sections.entries()]
        .sort(([left], [right]) => (left === null ? -1 : right === null ? 1 : byText(left, right)))
        .map(([heading, held]) => ({
          heading,
          lines: [...held]
            .sort((left, right) => right.injected - left.injected || byText(left.name, right.name))
            .map((entry) => ({
              name: entry.name,
              kind: entry.kind,
              summary: entry.summary,
              due: entry.due,
              when: entry.kind === "preference" ? entry.appliesWhen : [],
              seeAlso: [...(linked.get(entry.name) ?? [])].sort(byText),
            })),
        })),
    };
  };

  const findings = inForce.filter((entry) => entry.kind === "finding");
  const preferences = inForce.filter((entry) => entry.kind === "preference");
  const firstTool = (entry: Entry) => entry.tools[0] ?? null;
  const itsProjects = (entry: Entry) =>
    entry.projects.length === 0 ? null : [...entry.projects].sort(byText).join(", ");
  const names = (pick: (entry: Entry) => ReadonlyArray<string>) =>
    [...new Set(findings.flatMap(pick))].sort(byText);

  const everywhere = findings.filter(
    (entry) =>
      entry.projects.length === 0 && (entry.scope === "universal" || entry.tools.length === 0),
  );
  return [
    ...names((entry) => entry.projects).map((project) =>
      page(
        "project",
        project,
        findings.filter((entry) => entry.projects.includes(project)),
        firstTool,
      ),
    ),
    ...(everywhere.length === 0 ? [] : [page("everywhere", "", everywhere, firstTool)]),
    ...names((entry) => entry.tools).map((tool) =>
      page(
        "tool",
        tool,
        findings.filter((entry) => entry.tools.includes(tool)),
        itsProjects,
      ),
    ),
    ...(preferences.length === 0 ? [] : [page("you", "", preferences, itsProjects)]),
  ];
}

/** Lines past this are counted, not written: an agent's tool result is held to a few kilobytes. */
const MARKDOWN_LINES = 60;
const MARKDOWN_SUMMARY = 240;

/** A page as an agent reads it: every line ends with the finding it states, in brackets. */
export function tareMemoryPageMarkdown(page: TareMemoryPage): string {
  const title =
    page.kind === "project"
      ? `Project: ${page.name}`
      : page.kind === "tool"
        ? `Tool: ${page.name}`
        : page.kind === "everywhere"
          ? "Everywhere"
          : "Preferences";
  const out = [`# ${title}`];
  let written = 0;
  for (const section of page.sections) {
    if (written >= MARKDOWN_LINES) break;
    const fallback = page.kind === "tool" || page.kind === "you" ? "Everywhere" : "General";
    out.push("", `## ${section.heading ?? fallback}`);
    for (const line of section.lines) {
      if (written >= MARKDOWN_LINES) break;
      const summary =
        line.summary.length > MARKDOWN_SUMMARY
          ? `${line.summary.slice(0, MARKDOWN_SUMMARY)}…`
          : line.summary;
      const also =
        line.seeAlso.length === 0
          ? ""
          : ` See also ${line.seeAlso.map((name) => `[${name}]`).join(", ")}.`;
      out.push(
        `- ${summary.replace(/\s+/g, " ")} [${line.name}]${line.due ? " (review due)" : ""}${also}`,
      );
      written += 1;
    }
  }
  if (page.count > written) {
    out.push("", `${page.count - written} more are not shown. Search for them with tare_recall.`);
  }
  return out.join("\n");
}
