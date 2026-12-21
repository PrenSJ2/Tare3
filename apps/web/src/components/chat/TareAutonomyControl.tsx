import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/shell";
import { tareAutonomyApplies, tareAutonomyFit } from "@t3tools/client-runtime/state/tare-library";
import type { ScopedThreadRef, TareAutonomyLevel } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, InfinityIcon } from "lucide-react";

import { useQuietThreadShell } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { environmentThreadDetails } from "~/state/threads";
import { tareLibraryEnvironment } from "~/state/tareLibrary";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../ui/menu";

const selectModes = (thread: EnvironmentThreadStructure | null) =>
  thread === null
    ? null
    : {
        runtimeMode: thread.projection.thread.runtimeMode,
        interactionMode: thread.projection.thread.interactionMode,
      };

const LEVELS: ReadonlyArray<TareAutonomyLevel> = ["normal", "medium", "high"];
const isLevel = (value: unknown): value is TareAutonomyLevel =>
  LEVELS.includes(value as TareAutonomyLevel);

/**
 * tare's autonomy for this conversation: whether its `Stop` hook carries the conversation on when
 * it stops. Shown only where tare's hook is installed; the dial it turns is tare's own, shared by
 * every Tare3 conversation and by tare's other UIs. Hidden on conversations it does not act on:
 * another provider's, or one an agent started for itself (`tareAutonomyApplies`).
 */
export function TareAutonomyControl({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const result = useAtomValue(
    tareLibraryEnvironment.autonomy({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const modes = useAtomValue(environmentThreadDetails.quietThreadAtom(threadRef), selectModes);
  const canSet = useAtomValue(
    tareLibraryEnvironment.setAutonomyDial.permissionAtom(threadRef.environmentId),
  );
  const setDial = useAtomCommand(tareLibraryEnvironment.setAutonomyDial);
  const shell = useQuietThreadShell(threadRef);
  const providers = useAtomValue(
    serverEnvironment.configValueAtom(threadRef.environmentId),
    (config) => config?.providers,
  );
  const state = AsyncResult.getOrElse(result, () => null);
  if (state === null || !state.installed) return null;
  if (shell === null || !tareAutonomyApplies({ thread: shell, providers })) return null;

  const level = state.thread?.level ?? state.dial;
  const own = state.thread?.from === "own";
  const label = {
    normal: gt({ context: "autonomy level" })`Normal`,
    medium: gt({ context: "autonomy level" })`Medium`,
    high: gt({ context: "autonomy level" })`High`,
  };
  const fit =
    modes === null
      ? "fits"
      : tareAutonomyFit({
          level,
          runtimeMode: modes.runtimeMode,
          interactionMode: modes.interactionMode,
        });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button size="xs" variant={level === "normal" ? "ghost-muted" : "secondary"} />}
        className="shrink-0"
        aria-label={gt`tare autonomy: ${{ level: label[level] }}`}
        data-tare-autonomy={level}
      >
        <InfinityIcon aria-hidden className="size-3.5" />
        <span>{label[level]}</span>
        <ChevronDownIcon aria-hidden className="size-3.5 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-80">
        <DropdownMenuRadioGroup
          value={state.dial}
          onValueChange={(value) => {
            if (!isLevel(value) || value === state.dial) return;
            void setDial({
              environmentId: threadRef.environmentId,
              input: { threadId: threadRef.threadId, level: value },
            });
          }}
        >
          <DropdownMenuLabel>
            <T>tare autonomy, for every Tare3 conversation</T>
          </DropdownMenuLabel>
          <DropdownMenuRadioItem value="normal" closeOnClick disabled={!canSet}>
            <span className="flex flex-col">
              <span>{label.normal}</span>
              <span className="text-muted-foreground text-xs">
                <T>Stops when it stops</T>
              </span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="medium" closeOnClick disabled={!canSet}>
            <span className="flex flex-col">
              <span>{label.medium}</span>
              <span className="text-muted-foreground text-xs">
                <T>A supervisor reviews each stop and carries on</T>
              </span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="high" closeOnClick disabled={!canSet}>
            <span className="flex flex-col">
              <span>{label.high}</span>
              <span className="text-muted-foreground text-xs">
                <T>Carries on as you while you are away</T>
              </span>
            </span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {own ? (
          <p className="px-2 py-1.5 text-muted-foreground text-xs">
            <T>
              This conversation set its own level with /autonomy. Type /autonomy normal in it to
              follow the dial again.
            </T>
          </p>
        ) : null}
        {fit === "waits-for-approvals" ? (
          <p className="px-2 py-1.5 text-warning-foreground text-xs">
            <T>
              This conversation asks before commands, so High will wait for your approvals. Choose
              Auto or Full access under Permissions for it to carry on alone.
            </T>
          </p>
        ) : fit === "plans-only" ? (
          <p className="px-2 py-1.5 text-warning-foreground text-xs">
            <T>In plan mode, carrying on only adds to the plan.</T>
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
