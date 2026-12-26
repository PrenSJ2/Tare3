import { tareRememberInput } from "@t3tools/client-runtime/state/tare-memory";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { tareMemoryEnvironment } from "~/state/tareMemory";
import { useAtomCommand } from "~/state/use-atom-command";

/** Save a preference in the developer's own words; it is put in front of prompts from now on. */
export function RememberDialog({
  environmentId,
  projects,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  /** Project names memory already knows, offered for the "only in" field. */
  readonly projects: ReadonlyArray<string>;
  readonly onClose: () => void;
  readonly onSaved: (name: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const remember = useAtomCommand(tareMemoryEnvironment.remember, { reportFailure: false });
  const [text, setText] = useState("");
  const [terms, setTerms] = useState("");
  const [project, setProject] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            const form = tareRememberInput({ text, terms, project });
            if (!form.ok) {
              setError(
                form.missing === "text"
                  ? gt`Say what to remember.`
                  : gt`Add at least one word that says when it applies.`,
              );
              return;
            }
            setBusy(true);
            const result = await remember({ environmentId, input: form.input });
            setBusy(false);
            if (result._tag === "Success") return onSaved(result.value.name);
            if (isAtomCommandInterrupted(result)) return;
            setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Action failed`);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T context="dialog title, save a preference to tare's memory">Remember</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                A choice you want every later conversation to follow. It is put in front of a prompt
                that mentions one of its words.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-text`}>
                  <T>What to remember</T>
                </Label>
                <Textarea
                  id={`${id}-text`}
                  autoFocus
                  rows={3}
                  value={text}
                  placeholder={gt`Use uv for Python, never pip.`}
                  onChange={(event) => {
                    setText(event.target.value);
                    setError(null);
                  }}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-terms`}>
                  <T>When a prompt mentions</T>
                </Label>
                <Input
                  id={`${id}-terms`}
                  value={terms}
                  placeholder={gt`python, pip, virtualenv`}
                  onChange={(event) => {
                    setTerms(event.target.value);
                    setError(null);
                  }}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-project`}>
                  <T>Only in project (optional)</T>
                </Label>
                <Input
                  id={`${id}-project`}
                  value={project}
                  list={`${id}-projects`}
                  placeholder={gt({ context: "applies in every project" })`Everywhere`}
                  onChange={(event) => setProject(event.target.value)}
                />
                <datalist id={`${id}-projects`}>
                  {projects.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy}>
              <T context="button, save a preference to tare's memory">Remember</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
