import { useAtomValue } from "@effect/atom-react";
import {
  filterTareMemoryPages,
  tareMemoryPageCitation,
  tareMemoryPageCount,
  tareMemoryPageFilterFromKey,
  tareMemoryPageKind,
  tareMemoryPages,
  tareMemoryPageSectionTitle,
  tareMemoryPageTitle,
  type TareMemoryPage,
  type TareMemoryPageLine,
} from "@t3tools/client-runtime/state/tare-pages";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { BookOpenIcon } from "lucide-react";
import { T, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { cn } from "~/lib/utils";
import { formatEnvironmentQueryError } from "~/state/query";
import { tareLibraryEnvironment } from "~/state/tareLibrary";

import {
  LibraryNoMatches,
  LibraryShell,
  useLibraryEnvironment,
  type LibraryChip,
} from "./LibraryShell";
import type { LibrarySearch } from "./librarySearch";

const CHIPS: ReadonlyArray<LibraryChip> = [
  { key: "all", label: <T context="filter chip, every memory page">All</T> },
  { key: "projects", label: <T context="filter chip, one page per project">Projects</T> },
  { key: "tools", label: <T context="filter chip, one page per tool">Tools</T> },
];

export function PagesPage() {
  const search = useSearch({ from: "/_chat/library/pages" });
  const navigate = useNavigate({ from: "/library/pages" });
  const { environmentId, environments } = useLibraryEnvironment(search);
  const onSearchChange = (patch: Partial<LibrarySearch>) =>
    void navigate({ search: { ...search, ...patch }, replace: true });
  return (
    <LibraryShell
      view="pages"
      search={search}
      environmentId={environmentId}
      environments={environments}
      chips={environmentId === null ? [] : CHIPS}
      filter={tareMemoryPageFilterFromKey(search.filter)}
      onSearchChange={onSearchChange}
      table={
        environmentId === null ? (
          <PagesEmpty />
        ) : (
          <Pages environmentId={environmentId} search={search} onSearchChange={onSearchChange} />
        )
      }
      detail={null}
    />
  );
}

function PagesEmpty({ children }: { readonly children?: ReactNode }) {
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <BookOpenIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>No pages yet</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            Each project and tool gets a page here once tare has a finding about it that you kept.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}

function Pages({
  environmentId,
  search,
  onSearchChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly search: LibrarySearch;
  readonly onSearchChange: (patch: Partial<LibrarySearch>) => void;
}) {
  const resolve = useMessages();
  const result = useAtomValue(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const list = AsyncResult.getOrElse(result, () => null);
  if (list === null) {
    return result._tag === "Failure" ? (
      <PagesEmpty>
        <p className="text-sm text-destructive">
          {formatEnvironmentQueryError(result.cause, resolve)}
        </p>
      </PagesEmpty>
    ) : (
      <p className="p-4 text-sm text-muted-foreground">
        <T>Reading what tare knows…</T>
      </p>
    );
  }
  const pages = tareMemoryPages(list);
  if (pages.length === 0) return <PagesEmpty />;
  const shown = filterTareMemoryPages(
    pages,
    tareMemoryPageFilterFromKey(search.filter),
    search.q ?? "",
  );
  if (shown.length === 0) {
    return (
      <LibraryNoMatches
        onShowAll={() => onSearchChange({ filter: undefined, q: undefined, item: undefined })}
      />
    );
  }
  const open = shown.find((page) => page.key === search.item) ?? shown[0] ?? null;
  return (
    <div className="flex min-h-full gap-8">
      <nav className="w-56 shrink-0">
        <ul className="flex flex-col gap-0.5">
          {shown.map((page) => (
            <li key={page.key}>
              <button
                type="button"
                aria-current={page.key === open?.key ? "page" : undefined}
                className={cn(
                  "flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted/60 focus-visible:bg-muted/60",
                  page.key === open?.key && "bg-muted font-medium",
                )}
                onClick={() => onSearchChange({ item: page.key })}
              >
                <span className="min-w-0 flex-1 truncate">
                  {tareMemoryPageTitle(page, resolve, list.projectTitles)}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {page.count}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {open === null ? null : (
        <PageDocument
          key={open.key}
          page={open}
          titles={list.projectTitles}
          {...(search.env ? { env: search.env } : {})}
        />
      )}
    </div>
  );
}

function PageDocument({
  page,
  titles,
  env,
}: {
  readonly page: TareMemoryPage;
  readonly titles: TareProjectTitles | undefined;
  readonly env?: string;
}) {
  const resolve = useMessages();
  return (
    <article className="flex max-w-prose min-w-0 flex-1 flex-col gap-6 pb-10">
      <header className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">
          {tareMemoryPageKind(page, resolve)} · {tareMemoryPageCount(page, resolve)}
        </p>
        <h2 className="text-xl leading-snug font-medium break-words">
          {tareMemoryPageTitle(page, resolve, titles)}
        </h2>
      </header>
      {page.sections.map((section) => (
        <section key={section.heading ?? ""} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">
            {tareMemoryPageSectionTitle(page, section, resolve)}
          </h3>
          <ul className="flex flex-col gap-3">
            {section.lines.map((line) => (
              <PageLine key={line.name} line={line} {...(env ? { env } : {})} />
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}

function PageLine({ line, env }: { readonly line: TareMemoryPageLine; readonly env?: string }) {
  const search = (name: string) => ({
    ...(env ? { env } : {}),
    item: tareMemoryPageCitation(name),
  });
  const cite =
    "text-muted-foreground underline-offset-2 hover:text-foreground hover:underline break-all";
  return (
    <li className="flex flex-col gap-1 text-sm leading-relaxed">
      <p className="break-words">
        {line.summary}{" "}
        {line.due ? (
          <Badge variant="warning">
            <T context="memory entry whose review date has passed">review due</T>
          </Badge>
        ) : null}
      </p>
      {line.when.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          <T context="the words that bring a preference in front of a prompt">
            When a prompt mentions
          </T>{" "}
          {line.when.join(", ")}
        </p>
      )}
      <p className="text-xs">
        <Link to="/library/memory" search={search(line.name)} className={cn(cite, "font-mono")}>
          {line.name}
        </Link>
      </p>
      {line.seeAlso.length === 0 ? null : (
        <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          <T context="links to related memory entries follow">See also</T>
          {line.seeAlso.map((name) => (
            <Link
              key={name}
              to="/library/memory"
              search={search(name)}
              className={cn(cite, "font-mono")}
            >
              {name}
            </Link>
          ))}
        </p>
      )}
    </li>
  );
}
