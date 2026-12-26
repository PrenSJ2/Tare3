import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareProposal } from "@t3tools/contracts/tareLibrary";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { tareLibraryEnvironment } from "~/state/tareLibrary";
import { useAtomCommand } from "~/state/use-atom-command";

/** A refused or failed decision says why; the server's reasons (a conflict, already decided) matter. */
export function useDecisionOutcome() {
  const gt = useGT();
  const m = useMessages();
  return (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Action failed`,
          description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
        }),
      );
    }
    return false;
  };
}

export function Quote({ text }: { readonly text: string | null }) {
  return text ? (
    <blockquote className="border-l-2 border-border py-0.5 pl-3 text-sm leading-relaxed text-foreground">
      “{text}”
    </blockquote>
  ) : (
    <p className="text-sm text-muted-foreground">
      <T>tare kept no quote for this one.</T>
    </p>
  );
}

export function DetailHeading({
  kind,
  title,
}: {
  readonly kind: ReactNode;
  readonly title: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs text-muted-foreground">{kind}</p>
      <h2 className="text-base leading-snug font-medium break-words">{title}</h2>
    </div>
  );
}

export function DetailSection({
  title,
  children,
}: {
  readonly title: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <div className="text-sm">{children}</div>
    </section>
  );
}

export function ReasonForm({
  label,
  placeholder,
  confirmLabel,
  initial = "",
  multiline,
  notesLabel,
  onCancel,
  onSubmit,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly confirmLabel: string;
  readonly initial?: string;
  readonly multiline?: boolean;
  readonly notesLabel?: string;
  readonly onCancel: () => void;
  readonly onSubmit: (text: string, notes: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(initial);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!text.trim() || busy) return;
        setBusy(true);
        const done = await onSubmit(text, notes);
        setBusy(false);
        if (done) onCancel();
      }}
    >
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        value={text}
        rows={multiline ? 4 : 2}
        onChange={(event) => setText(event.target.value)}
      />
      {notesLabel ? (
        <Textarea
          aria-label={notesLabel}
          placeholder={notesLabel}
          value={notes}
          rows={2}
          onChange={(event) => setNotes(event.target.value)}
        />
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!text.trim() || busy}>
          {confirmLabel}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
      </div>
    </form>
  );
}

/** Keep, Edit and Reject for a memory proposal; the new words and the reason are asked in place. */
export function ProposalDecisionButtons({
  environmentId,
  proposal,
}: {
  readonly environmentId: EnvironmentId;
  readonly proposal: TareProposal;
}) {
  const gt = useGT();
  const [mode, setMode] = useState<"idle" | "edit" | "reject">("idle");
  const keep = useAtomCommand(tareLibraryEnvironment.keep);
  const keepRevised = useAtomCommand(tareLibraryEnvironment.keepRevised);
  const reject = useAtomCommand(tareLibraryEnvironment.reject);
  const decided = useDecisionOutcome();
  const canDecide = useAtomValue(tareLibraryEnvironment.keep.permissionAtom(environmentId));
  const editable = proposal.kind === "finding" || proposal.kind === "preference";
  if (mode === "edit") {
    return (
      <ReasonForm
        label={gt`What to keep`}
        placeholder={gt`Say it in your own words`}
        confirmLabel={gt`Keep`}
        initial={proposal.text}
        multiline
        notesLabel={gt`Notes (optional)`}
        onCancel={() => setMode("idle")}
        onSubmit={async (text, notes) =>
          decided(await keepRevised({ environmentId, input: { id: proposal.id, text, notes } }))
        }
      />
    );
  }
  if (mode === "reject") {
    return (
      <ReasonForm
        label={gt`Why reject it`}
        placeholder={gt`Why, so it is not proposed again`}
        confirmLabel={gt`Reject`}
        onCancel={() => setMode("idle")}
        onSubmit={async (reason) =>
          decided(await reject({ environmentId, input: { id: proposal.id, reason } }))
        }
      />
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        disabled={!canDecide}
        onClick={async () => {
          decided(await keep({ environmentId, input: { id: proposal.id } }));
        }}
      >
        <T context="verb, accept a proposal">Keep</T>
      </Button>
      {editable ? (
        <Button size="sm" variant="outline" disabled={!canDecide} onClick={() => setMode("edit")}>
          <T context="verb, change the words before keeping">Edit</T>
        </Button>
      ) : null}
      <Button size="sm" variant="outline" disabled={!canDecide} onClick={() => setMode("reject")}>
        <T context="verb, decline a proposal">Reject</T>
      </Button>
    </div>
  );
}
