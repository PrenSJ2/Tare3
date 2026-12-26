import type { TareMemoryList, TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import {
  compileTareMemoryPages,
  type TareMemoryPage,
  type TareMemoryPageSection,
} from "@t3tools/shared/tareMemoryPages";
import { msg, part, plural, type M } from "gt-i18n";

export type {
  TareMemoryPage,
  TareMemoryPageLine,
  TareMemoryPageSection,
} from "@t3tools/shared/tareMemoryPages";

/**
 * The pages of the memory list a client already holds. Nothing more is read from the server: a
 * page is that list grouped, so it is as current as the list.
 */
export const tareMemoryPages = (list: TareMemoryList): ReadonlyArray<TareMemoryPage> =>
  compileTareMemoryPages(list.entries);

export type TareMemoryPageFilter = "all" | "projects" | "tools";

export const tareMemoryPageFilterFromKey = (key: string | undefined): TareMemoryPageFilter =>
  key === "projects" || key === "tools" ? key : "all";

/** Pages of one kind whose name, or one of whose lines, holds every word searched for. */
export function filterTareMemoryPages(
  pages: ReadonlyArray<TareMemoryPage>,
  filter: TareMemoryPageFilter,
  query: string,
): ReadonlyArray<TareMemoryPage> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return pages.filter((page) => {
    if (filter === "projects" && page.kind !== "project") return false;
    if (filter === "tools" && page.kind !== "tool") return false;
    if (words.length === 0) return true;
    const text = [
      page.name,
      ...page.sections.flatMap((section) => [
        section.heading ?? "",
        ...section.lines.flatMap((line) => [line.summary, line.name]),
      ]),
    ]
      .join("\n")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function tareMemoryPageTitle(
  page: TareMemoryPage,
  resolve: M,
  titles?: TareProjectTitles,
): string {
  if (page.kind === "everywhere") {
    return resolve(
      msg({ context: "page of what tare knows that holds in every project" })`Everywhere`,
    );
  }
  if (page.kind === "you") {
    return resolve(msg({ context: "page of the developer's own standing preferences" })`You`);
  }
  return (page.kind === "project" ? titles?.[page.name] : undefined) ?? page.name;
}

/** What a page is about, beside its title in the list. */
export function tareMemoryPageKind(page: TareMemoryPage, resolve: M): string {
  switch (page.kind) {
    case "project":
      return resolve(msg({ context: "kind of memory page" })`Project`);
    case "tool":
      return resolve(msg({ context: "kind of memory page" })`Tool`);
    case "everywhere":
      return resolve(msg({ context: "kind of memory page" })`Every project`);
    case "you":
      return resolve(msg({ context: "kind of memory page" })`Preferences`);
  }
}

export function tareMemoryPageCount(page: TareMemoryPage, resolve: M): string {
  const count = page.count;
  return page.kind === "you"
    ? resolve(
        msg`${plural(
          { count },
          { one: part`${{ count }} preference`, other: part`${{ count }} preferences` },
        )}`,
      )
    : resolve(
        msg`${plural({ count }, { one: part`${{ count }} finding`, other: part`${{ count }} findings` })}`,
      );
}

/** A section's heading: its tool or projects, or what it means to have none on this page. */
export function tareMemoryPageSectionTitle(
  page: TareMemoryPage,
  section: TareMemoryPageSection,
  resolve: M,
): string {
  if (section.heading !== null) return section.heading;
  return page.kind === "tool" || page.kind === "you"
    ? resolve(msg({ context: "applies in every project" })`Everywhere`)
    : resolve(msg({ context: "heading for findings about no one tool" })`General`);
}

/** The Memory row a line cites, as the Memory page's `item` names it. */
export const tareMemoryPageCitation = (name: string) => `entry:${name}`;
