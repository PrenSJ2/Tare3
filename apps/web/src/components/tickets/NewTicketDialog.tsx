import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IssueScopeRef } from "@t3tools/contracts/issue";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";

import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

/** Files a ticket in a project's tracker: a title and, if there is one yet, a brief. */
export function NewTicketDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: { readonly environmentId: EnvironmentId; readonly scope: IssueScopeRef };
}) {
  const gt = useGT();
  const titleId = useId();
  const briefId = useId();
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [saving, setSaving] = useState(false);
  const create = useAtomCommand(issueEnvironment.create, { reportFailure: false });
  const close = () => {
    setTitle("");
    setBrief("");
    props.onOpenChange(false);
  };
  const submit = async () => {
    const trimmed = title.trim();
    if (trimmed === "" || saving) return;
    setSaving(true);
    const { environmentId, scope } = props.target;
    const result = await create({
      environmentId,
      input: { ...scope, title: trimmed, body: brief, labels: [], assignees: [] },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not create the ticket`,
        description: readableFailure(squashAtomCommandFailure(result), gt`The tracker refused it.`),
      });
      return;
    }
    refreshIssueLists(environmentId);
    close();
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? props.onOpenChange(true) : close())}>
      <DialogPopup>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>New ticket</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                A ticket can start with just a title. Add a brief when you know what done looks
                like.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor={titleId}>
                  <T context="a ticket's title">Title</T>
                </Label>
                <Input
                  id={titleId}
                  dir="auto"
                  autoFocus
                  value={title}
                  maxLength={1024}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={briefId}>
                  <T context="a ticket's description">Brief</T>
                </Label>
                <Textarea
                  id={briefId}
                  dir="auto"
                  rows={6}
                  value={brief}
                  onChange={(event) => setBrief(event.target.value)}
                />
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={title.trim() === "" || saving}>
              <T context="files a new ticket">Create</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
