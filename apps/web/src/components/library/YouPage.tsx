import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  searchTareYouSections,
  tareContestedTraitsNote,
  tareContestedTraitsTitle,
  tareTraitGroupTitle,
  tareTraitKey,
  tareTraitKindLabel,
  tareTraitProjects,
  tareTraitProposalKey,
  tareYouProfileSizeLine,
  tareYouSections,
  tareYouSectionsEmpty,
  tareYouStatusLine,
  type TareTrait,
  type TareTraitProposal,
} from "@t3tools/client-runtime/state/tare-you";
import {
  tareTraitQuotes,
  type EditorId,
  type EnvironmentId,
  type TareTraitKind,
  type TareYouProfile,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { UserRoundIcon } from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { plural, part, T, useGT, useMessages, Var } from "gt-react";
import { useContext, useState, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Table, TableBody, TableCell, TableRow } from "~/components/ui/table";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useOpenInPreferredEditor } from "~/editorPreferences";
import { formatEnvironmentQueryError } from "~/state/query";
import { tareLibraryEnvironment } from "~/state/tareLibrary";
import { tareYouEnvironment } from "~/state/tareYou";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  DetailHeading,
  DetailSection,
  ProposalDecisionButtons,
  Quote,
  ReasonForm,
  useDecisionOutcome,
} from "./libraryDetail";
import { formatLibraryDay } from "./libraryFormat";
import {
  LibraryNoMatches,
  LibraryShell,
  useLibraryEnvironment,
  type LibraryChip,
} from "./LibraryShell";
import type { LibrarySearch } from "./librarySearch";

type YouFilter = "all" | "waiting" | "archived";

const filterFromKey = (key: string | undefined): YouFilter =>
  key === "waiting" || key === "archived" ? key : "all";

export function YouPage() {
  const search = useSearch({ from: "/_chat/library/you" });
  const navigate = useNavigate({ from: "/library/you" });
  const { environmentId, environments } = useLibraryEnvironment(search);
  const onSearchChange = (patch: Partial<LibrarySearch>) =>
    void navigate({ search: { ...search, ...patch }, replace: true });
  if (environmentId === null) {
    return (
      <LibraryShell
        view="you"
        search={search}
        environmentId={null}
        environments={environments}
        chips={[]}
        filter="all"
        onSearchChange={onSearchChange}
        table={<YouEmpty />}
        detail={null}
      />
    );
  }
  const availableEditors =
    environments.find((e) => e.environmentId === environmentId)?.serverConfig?.availableEditors ??
    [];
  return (
    <YouLibrary
      environmentId={environmentId}
      environments={environments}
      availableEditors={availableEditors}
      search={search}
      onSearchChange={onSearchChange}
    />
  );
}

function YouEmpty({ children }: { readonly children?: ReactNode }) {
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <UserRoundIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>Nothing learned about you yet</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            tare reads what you type across all your projects and proposes a trait when the same
            habit shows up in more than one. Each waits here, with your own words, for you to keep
            or reject.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}

function YouLibrary({
  environmentId,
  environments,
  availableEditors,
  search,
  onSearchChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly environments: ReturnType<typeof useLibraryEnvironment>["environments"];
  readonly availableEditors: readonly EditorId[];
  readonly search: LibrarySearch;
  readonly onSearchChange: (patch: Partial<LibrarySearch>) => void;
}) {
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const memoryResult = useAtomValue(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const list = AsyncResult.getOrElse(memoryResult, () => null);
  const filter = filterFromKey(search.filter);
  const all = list ? tareYouSections(list) : null;
  const found = all ? searchTareYouSections(all, search.q ?? "") : null;
  const waiting = found === null || filter === "archived" ? [] : found.waiting;
  const kept = found === null || filter !== "all" ? [] : found.kept;
  const contested = found === null || filter !== "all" ? [] : found.contested;
  const retired = found === null || filter !== "archived" ? [] : found.retired;
  const shownTraits = [...kept.flatMap((group) => group.traits), ...contested, ...retired];
  const shownKeys = [...waiting.map(tareTraitProposalKey), ...shownTraits.map(tareTraitKey)];
  const selectedKey = shownKeys.find((key) => key === search.item) ?? shownKeys[0] ?? null;
  const selectedProposal = waiting.find(
    (proposal) => tareTraitProposalKey(proposal) === selectedKey,
  );
  const selectedTrait = shownTraits.find((trait) => tareTraitKey(trait) === selectedKey);
  const hasAny = all !== null && !tareYouSectionsEmpty(all);
  const onSelect = (key: string) => onSearchChange({ item: key });
  const chips: LibraryChip[] = [
    { key: "all", label: <T context="filter chip, waiting and kept traits">All</T> },
    {
      key: "waiting",
      label: (
        <T context="filter chip, trait proposals waiting for the developer">
          Waiting <Var>{all?.waiting.length ?? 0}</Var>
        </T>
      ),
    },
    { key: "archived", label: <T context="filter chip, archived entries">Archived</T> },
  ];
  const traits =
    list === null ? (
      memoryResult._tag === "Failure" ? (
        <YouEmpty>
          <p className="text-sm text-destructive">
            {formatEnvironmentQueryError(memoryResult.cause, resolve)}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => tareYouEnvironment.reread(environmentId, registry)}
          >
            <T>Retry</T>
          </Button>
        </YouEmpty>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">
          <T>Reading what tare knows about you…</T>
        </p>
      )
    ) : shownKeys.length === 0 ? (
      !hasAny ? (
        <YouEmpty />
      ) : search.q ? (
        <LibraryNoMatches
          onShowAll={() => onSearchChange({ filter: undefined, q: undefined, item: undefined })}
        />
      ) : (
        <p className="p-4 text-sm text-muted-foreground">
          {filter === "waiting" ? (
            <T>No trait is waiting for you.</T>
          ) : filter === "archived" ? (
            <T>No trait is archived.</T>
          ) : (
            <T>You have kept no trait yet, so nothing about you is told to tare's models.</T>
          )}
        </p>
      )
    ) : (
      <>
        {waiting.length > 0 ? (
          <PageSection title={<T context="heading, trait proposals to decide">Waiting for you</T>}>
            <Table>
              <TableBody>
                {waiting.map((proposal) => (
                  <TraitRow
                    key={proposal.id}
                    rowKey={tareTraitProposalKey(proposal)}
                    selected={tareTraitProposalKey(proposal) === selectedKey}
                    text={proposal.text}
                    kind={proposal.trait}
                    excerpt={proposal.excerpt}
                    onSelect={onSelect}
                  />
                ))}
              </TableBody>
            </Table>
          </PageSection>
        ) : null}
        {kept.map((group) => (
          <PageSection key={group.kind} title={tareTraitGroupTitle(group.kind, resolve)}>
            <Table>
              <TableBody>
                {group.traits.map((trait) => (
                  <TraitRow
                    key={trait.name}
                    rowKey={tareTraitKey(trait)}
                    selected={tareTraitKey(trait) === selectedKey}
                    text={trait.summary}
                    excerpt={trait.evidence}
                    onSelect={onSelect}
                  />
                ))}
              </TableBody>
            </Table>
          </PageSection>
        ))}
        {filter === "all" && kept.length === 0 && !search.q ? (
          <p className="text-sm text-muted-foreground">
            <T>You have kept no trait yet, so nothing about you is told to tare's models.</T>
          </p>
        ) : null}
        {contested.length > 0 ? (
          <PageSection title={tareContestedTraitsTitle(resolve)}>
            <p className="text-xs text-muted-foreground">{tareContestedTraitsNote(resolve)}</p>
            <Table>
              <TableBody>
                {contested.map((trait) => (
                  <TraitRow
                    key={trait.name}
                    rowKey={tareTraitKey(trait)}
                    selected={tareTraitKey(trait) === selectedKey}
                    text={trait.summary}
                    kind={trait.trait}
                    excerpt={trait.evidence}
                    onSelect={onSelect}
                  />
                ))}
              </TableBody>
            </Table>
          </PageSection>
        ) : null}
        {retired.length > 0 ? (
          <PageSection title={<T context="heading, archived or replaced traits">Archived</T>}>
            <Table>
              <TableBody>
                {retired.map((trait) => (
                  <TraitRow
                    key={trait.name}
                    rowKey={tareTraitKey(trait)}
                    selected={tareTraitKey(trait) === selectedKey}
                    text={trait.summary}
                    kind={trait.trait}
                    excerpt={trait.evidence}
                    onSelect={onSelect}
                  />
                ))}
              </TableBody>
            </Table>
          </PageSection>
        ) : null}
      </>
    );
  return (
    <LibraryShell
      view="you"
      search={search}
      environmentId={environmentId}
      environments={environments}
      chips={chips}
      filter={filter}
      onSearchChange={onSearchChange}
      table={
        <div className="flex flex-col gap-6">
          <LearnerStatus environmentId={environmentId} />
          {traits}
          {filter === "all" ? <ProfileBlocks environmentId={environmentId} /> : null}
        </div>
      }
      detail={
        selectedProposal ? (
          <TraitProposalDetail
            key={selectedProposal.id}
            environmentId={environmentId}
            proposal={selectedProposal}
          />
        ) : selectedTrait ? (
          <TraitDetail
            key={selectedTrait.name}
            environmentId={environmentId}
            availableEditors={availableEditors}
            trait={selectedTrait}
          />
        ) : null
      }
    />
  );
}

function PageSection({
  title,
  children,
}: {
  readonly title: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{title}</h2>
      {children}
    </section>
  );
}

function TraitRow({
  rowKey,
  selected,
  text,
  kind,
  excerpt,
  onSelect,
}: {
  readonly rowKey: string;
  readonly selected: boolean;
  readonly text: string;
  /** Shown where the row's section does not already say the kind. */
  readonly kind?: TareTraitKind;
  readonly excerpt: string | null;
  readonly onSelect: (key: string) => void;
}) {
  const resolve = useMessages();
  const first = tareTraitQuotes(excerpt)[0];
  const projects = tareTraitProjects(excerpt);
  return (
    <TableRow
      data-state={selected ? "selected" : undefined}
      className="cursor-pointer"
      onClick={() => onSelect(rowKey)}
    >
      <TableCell className="whitespace-normal">
        <button
          type="button"
          className="text-left leading-snug outline-none focus-visible:underline"
          onClick={(event) => {
            event.stopPropagation();
            onSelect(rowKey);
          }}
        >
          {text}
        </button>
        {first ? (
          <p className="line-clamp-1 text-xs text-muted-foreground">“{first.quote}”</p>
        ) : null}
      </TableCell>
      <TableCell className="w-48 whitespace-normal">
        <span className="text-xs text-muted-foreground">{projects.join(", ")}</span>
      </TableCell>
      {kind ? (
        <TableCell className="w-28">
          <Badge variant="outline">{tareTraitKindLabel(kind, resolve)}</Badge>
        </TableCell>
      ) : null}
    </TableRow>
  );
}

function LearnerStatus({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const resolve = useMessages();
  const result = useAtomValue(tareYouEnvironment.status(environmentId));
  const status = AsyncResult.getOrElse(result, () => null);
  const learnNow = useAtomCommand(tareYouEnvironment.learnNow);
  const settled = useDecisionOutcome();
  const canRun = useAtomValue(tareYouEnvironment.learnNow.permissionAtom(environmentId));
  if (status === null) {
    return result._tag === "Failure" ? (
      <p className="text-sm text-destructive">
        {formatEnvironmentQueryError(result.cause, resolve)}
      </p>
    ) : null;
  }
  // The status line already says so when a pass runs, and when no model is the only thing wrong.
  const blocked = !canRun ? (
    <T>You are not allowed to start a pass on this machine.</T>
  ) : !status.modelAvailable && !status.running && status.error !== null ? (
    <T>No model is available on this machine, so a pass cannot run.</T>
  ) : null;
  return (
    <section className="flex flex-wrap items-start gap-3 rounded-xl bg-muted/40 p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm leading-relaxed break-words">{tareYouStatusLine(status, resolve)}</p>
        {blocked ? <p className="text-xs text-muted-foreground">{blocked}</p> : null}
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={!canRun || status.running || !status.modelAvailable}
        onClick={async () => {
          settled(await learnNow({ environmentId, input: {} }));
        }}
      >
        <T context="verb, start a learn pass">Learn now</T>
      </Button>
    </section>
  );
}

function ProfileBlocks({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const resolve = useMessages();
  const result = useAtomValue(tareYouEnvironment.profile(environmentId));
  const profile = AsyncResult.getOrElse(result, () => null);
  if (profile === null) {
    return result._tag === "Failure" ? (
      <p className="text-sm text-destructive">
        {formatEnvironmentQueryError(result.cause, resolve)}
      </p>
    ) : null;
  }
  return (
    <>
      <PageSection title={<T>What the orchestrator and the supervisor are told</T>}>
        {profile.text === "" ? (
          <p className="text-sm text-muted-foreground">
            <T>Nothing yet. What you keep above is told to them from then on.</T>
          </p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              <T>
                Exactly this text goes into each project orchestrator's brief and into the autonomy
                supervisor's prompts.
              </T>
            </p>
            <pre className="overflow-x-auto rounded-lg bg-muted/40 p-3 text-xs leading-relaxed whitespace-pre-wrap">
              {profile.text}
            </pre>
            <p className="text-xs text-muted-foreground">
              {tareYouProfileSizeLine(profile, resolve)}
            </p>
          </>
        )}
      </PageSection>
      <ProjectProfiles projects={profile.projects} />
    </>
  );
}

function ProjectProfiles({ projects }: { readonly projects: TareYouProfile["projects"] }) {
  const gt = useGT();
  return (
    <PageSection title={<T>Projects with their own profile</T>}>
      {projects.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No project has its own profile yet, so this one is all the supervisor goes by.</T>
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            <T>
              In these projects the supervisor follows the project's own profile wherever it differs
              from the one above.
            </T>
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {projects.map((project) => {
              const built = [
                project.builtOn
                  ? gt({
                      context: "when a project's profile was built",
                    })`built ${{ day: formatLibraryDay(project.builtOn) }}`
                  : null,
                project.replies === null
                  ? null
                  : gt`${plural(
                      { count: project.replies },
                      {
                        one: part`from ${{ count: project.replies }} reply of yours`,
                        other: part`from ${{ count: project.replies }} replies of yours`,
                      },
                    )}`,
              ].filter(Boolean);
              return (
                <li key={project.name} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="break-all">{project.name}</span>
                  <span className="text-xs text-muted-foreground">{built.join(" · ")}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </PageSection>
  );
}

/** The developer's own words a trait rests on, each with the project they were typed in. */
function TraitQuotes({ excerpt }: { readonly excerpt: string | null }) {
  const quotes = tareTraitQuotes(excerpt);
  if (quotes.length === 0) return <Quote text={null} />;
  return (
    <ul className="flex flex-col gap-2">
      {quotes.map((quote) => (
        <li key={`${quote.project}\n${quote.quote}`} className="flex flex-col gap-0.5">
          <Quote text={quote.quote} />
          {quote.project ? (
            <p className="pl-3 text-xs text-muted-foreground">{quote.project}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function TraitProposalDetail({
  environmentId,
  proposal,
}: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareTraitProposal;
}) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <div className="flex flex-col gap-4">
      <DetailHeading
        kind={
          <>
            {tareTraitKindLabel(proposal.trait, resolve)} ·{" "}
            {gt({ context: "memory state, waiting for the developer" })`proposed`}
          </>
        }
        title={proposal.text}
      />
      <DetailSection title={<T context="heading, the developer's own words">What you said</T>}>
        <TraitQuotes excerpt={proposal.excerpt || null} />
      </DetailSection>
      {proposal.why ? (
        <DetailSection title={<T>Why it matters</T>}>{proposal.why}</DetailSection>
      ) : null}
      {proposal.how ? (
        <DetailSection title={<T>How to apply it</T>}>{proposal.how}</DetailSection>
      ) : null}
      {proposal.duplicateOf ? (
        <DetailSection title={<T>Looks like</T>}>{proposal.duplicateOf}</DetailSection>
      ) : null}
      <ProposalDecisionButtons environmentId={environmentId} proposal={proposal} />
      <p className="text-xs text-muted-foreground">
        <T>
          Keeping it tells the orchestrator and the supervisor of every project. Rejecting it keeps
          tare from proposing it again.
        </T>
      </p>
    </div>
  );
}

function TraitDetail({
  environmentId,
  availableEditors,
  trait,
}: {
  readonly environmentId: EnvironmentId;
  readonly availableEditors: readonly EditorId[];
  readonly trait: TareTrait;
}) {
  const gt = useGT();
  const m = useMessages();
  const [archiving, setArchiving] = useState(false);
  const confirm = useAtomCommand(tareLibraryEnvironment.confirm);
  const archive = useAtomCommand(tareLibraryEnvironment.archive);
  const decided = useDecisionOutcome();
  const canDecide = useAtomValue(tareLibraryEnvironment.archive.permissionAtom(environmentId));
  const openInEditor = useOpenInPreferredEditor(environmentId, availableEditors);
  const projects = tareTraitProjects(trait.evidence);
  const learned = [trait.source, trait.savedOn ? formatLibraryDay(trait.savedOn) : null].filter(
    Boolean,
  );
  const more = trait.body.trim();
  return (
    <div className="flex flex-col gap-4">
      <DetailHeading
        kind={
          <>
            {tareTraitKindLabel(trait.trait, m)} ·{" "}
            {gt({ context: "applies in every project" })`Everywhere`}
          </>
        }
        title={trait.summary}
      />
      {more !== "" && more !== trait.summary.trim() ? (
        <DetailSection title={<T context="heading, the whole text of a trait">In full</T>}>
          <p className="break-words whitespace-pre-wrap">{more}</p>
        </DetailSection>
      ) : null}
      <DetailSection title={<T context="heading, the developer's own words">What you said</T>}>
        <TraitQuotes excerpt={trait.evidence} />
      </DetailSection>
      <DetailSection title={<T context="heading, where and when a trait was learned">Learned</T>}>
        {projects.length > 0 ? (
          <T>
            Seen in <Var>{projects.join(", ")}</Var>
          </T>
        ) : (
          <T>tare kept no record of the projects it was seen in.</T>
        )}
        {learned.length > 0 ? (
          <p className="text-xs break-all text-muted-foreground">{learned.join(" · ")}</p>
        ) : null}
      </DetailSection>
      {trait.statusNote ? (
        <DetailSection
          title={trait.status === "archived" ? <T>Why it was archived</T> : <T>What was seen</T>}
        >
          {trait.statusNote}
        </DetailSection>
      ) : null}
      {trait.supersededBy ? (
        <DetailSection title={<T>Replaced by</T>}>{trait.supersededBy}</DetailSection>
      ) : null}
      {archiving ? (
        <ReasonForm
          label={gt`Why archive it`}
          placeholder={gt`Why it no longer holds`}
          confirmLabel={gt`Archive`}
          onCancel={() => setArchiving(false)}
          onSubmit={async (reason) =>
            decided(await archive({ environmentId, input: { name: trait.name, reason } }))
          }
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          {trait.status === "active" ? null : (
            <Button
              size="sm"
              disabled={!canDecide}
              onClick={async () => {
                decided(await confirm({ environmentId, input: { name: trait.name } }));
              }}
            >
              {trait.status === "archived" ? <T>Restore</T> : <T>Still true</T>}
            </Button>
          )}
          {trait.status === "archived" ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={!canDecide}
              onClick={() => setArchiving(true)}
            >
              <T context="verb">Archive</T>
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={availableEditors.length === 0}
            onClick={async () => {
              const result = await openInEditor(trait.path, { exactPath: true });
              if (result._tag === "Success") return;
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Could not open the file`,
                  description:
                    thrownErrorMessage(squashAtomCommandFailure(result), m) ?? trait.path,
                }),
              );
            }}
          >
            <T context="verb, opens the file in an editor">Edit</T>
          </Button>
        </div>
      )}
    </div>
  );
}
