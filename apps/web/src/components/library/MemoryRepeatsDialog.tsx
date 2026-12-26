import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  tareLintPlace,
  tareLintProjects,
  tareMemoryLintIsClean,
} from "@t3tools/client-runtime/state/tare-memory";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareMemoryLintGroup } from "@t3tools/contracts/tare/memory";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages, Var } from "gt-react";
import { useContext, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { formatEnvironmentQueryError } from "~/state/query";
import { tareMemoryEnvironment } from "~/state/tareMemory";
import { useAtomCommand } from "~/state/use-atom-command";

function Group({
  group,
  action,
  eachText,
}: {
  readonly group: TareMemoryLintGroup;
  readonly action?: ReactNode;
  /** The copies differ in what they say, so each is shown in its own words. */
  readonly eachText?: boolean;
}) {
  const m = useMessages();
  return (
    <li className="flex flex-col gap-1.5 rounded-lg bg-muted/40 p-3">
      {eachText ? null : (
        <div className="flex items-start gap-3">
          <p className="min-w-0 flex-1 text-sm leading-snug">{group.entries[0]?.text}</p>
          {action}
        </div>
      )}
      <ul className="flex flex-col gap-1">
        {group.entries.map((entry) => (
          <li key={entry.ref} className="flex flex-col gap-0.5">
            {eachText ? <p className="text-sm leading-snug">{entry.text}</p> : null}
            <span className="truncate text-xs text-muted-foreground">
              {tareLintPlace(entry, m)}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

function Section({
  title,
  count,
  groups,
  proposeIn,
  eachText,
}: {
  readonly title: ReactNode;
  readonly count: number;
  readonly groups: ReadonlyArray<TareMemoryLintGroup>;
  /** Set for the repeats: each can be proposed, on this machine. */
  readonly proposeIn?: EnvironmentId;
  readonly eachText?: boolean;
}) {
  if (count === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">
        {title} · {count}
      </h3>
      <ul className="flex flex-col gap-2">
        {groups.map((group) => (
          <Group
            key={group.entries.map((entry) => entry.ref).join("\n")}
            group={group}
            action={
              proposeIn ? <ProposeRepeat environmentId={proposeIn} group={group} /> : undefined
            }
            {...(eachText ? { eachText } : {})}
          />
        ))}
      </ul>
      {count > groups.length ? (
        <p className="text-xs text-muted-foreground">
          <T>
            <Var>{count - groups.length}</Var> more not shown.
          </T>
        </p>
      ) : null}
    </section>
  );
}

/** Files one repeated rule as a preference for every project, and says what became of it. */
function ProposeRepeat({
  environmentId,
  group,
}: {
  readonly environmentId: EnvironmentId;
  readonly group: TareMemoryLintGroup;
}) {
  const gt = useGT();
  const m = useMessages();
  const propose = useAtomCommand(tareMemoryEnvironment.proposePromotions, {
    reportFailure: false,
  });
  const canPropose = useAtomValue(
    tareMemoryEnvironment.proposePromotions.permissionAtom(environmentId),
  );
  const [state, setState] = useState<"idle" | "busy" | "filed" | "known">("idle");
  if (state === "filed" || state === "known") {
    return (
      <span className="shrink-0 text-xs text-muted-foreground">
        {state === "filed" ? (
          <T context="a proposal was filed for this repeated rule">Proposed</T>
        ) : (
          <T>Already saved or waiting</T>
        )}
      </span>
    );
  }
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={!canPropose || state === "busy"}
      aria-label={gt`Propose it for every project: ${{ projects: tareLintProjects(group.entries).join(", ") }}`}
      onClick={async () => {
        setState("busy");
        const filed = await propose({ environmentId, input: { keys: [group.key] } });
        if (filed._tag === "Success") {
          return setState(filed.value.filed.length > 0 ? "filed" : "known");
        }
        setState("idle");
        if (isAtomCommandInterrupted(filed)) return;
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Action failed`,
            description: thrownErrorMessage(squashAtomCommandFailure(filed), m) ?? undefined,
          }),
        );
      }}
    >
      <T context="button, file a repeated rule as a proposal for every project">Propose</T>
    </Button>
  );
}

/** The check across every place a rule is written down: repeats, doubles and contradictions. */
export function MemoryRepeatsDialog({
  environmentId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const query = tareMemoryEnvironment.lint({ environmentId, input: {} });
  const result = useAtomValue(query);
  const report = AsyncResult.getOrElse(result, () => null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Check for repeats</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Rules written down in more than one place: tare's memory, Claude's own memory and your
              CLAUDE.md files. Nothing here changes a file.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {report === null ? (
            result._tag === "Failure" ? (
              <div className="flex flex-col items-start gap-2">
                <p className="text-sm text-destructive">
                  {formatEnvironmentQueryError(result.cause, m)}
                </p>
                <Button variant="outline" size="sm" onClick={() => registry.refresh(query)}>
                  <T>Retry</T>
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                <T>Reading every rule…</T>
              </p>
            )
          ) : tareMemoryLintIsClean(report) ? (
            <p className="text-sm text-muted-foreground">
              <T>No rule is repeated across projects, and none contradict each other.</T>
            </p>
          ) : (
            <div className="flex flex-col gap-5">
              <Section
                title={<T>Said in several projects, and nowhere for all of them</T>}
                count={report.repeatCount}
                groups={report.repeats}
                proposeIn={environmentId}
              />
              <Section
                title={<T>Said twice in the same place</T>}
                count={report.twiceCount}
                groups={report.twice}
              />
              <Section
                title={<T>About the same thing, and one says not to</T>}
                count={report.conflictCount}
                groups={report.conflicts}
                eachText
              />
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
