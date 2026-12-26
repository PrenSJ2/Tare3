import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  tareAutonomyActivity,
  tareAutonomyDeciding,
  tareAutonomyFit,
  tareAutonomyLevelCopy,
  TARE_AUTONOMY_LEVELS,
} from "@t3tools/client-runtime/state/tare-library";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, InfinityIcon } from "lucide-react";

import { useTareAutonomy } from "~/hooks/useTareAutonomy";
import { environmentThreadDetails } from "~/state/threads";
import { tareLibraryEnvironment } from "~/state/tareLibrary";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/menu";

const selectModes = (thread: EnvironmentThreadStructure | null) =>
  thread === null
    ? null
    : {
        runtimeMode: thread.projection.thread.runtimeMode,
        interactionMode: thread.projection.thread.interactionMode,
      };

const isLevel = (value: unknown): value is TareAutonomyLevel =>
  TARE_AUTONOMY_LEVELS.includes(value as TareAutonomyLevel);

/** What the supervisor did at the last stops. Mounted with the open menu, so it reads then. */
function TareAutonomyActivity({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const result = useAtomValue(
    tareLibraryEnvironment.autonomyDecisions({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const activity = tareAutonomyActivity(
    AsyncResult.getOrElse(result, () => null),
    m,
  );
  if (activity.carriedOn === null && activity.rows.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <div className="flex flex-col gap-1.5 px-2 py-1.5 text-xs" data-tare-autonomy-activity>
        {activity.carriedOn === null ? null : <p>{activity.carriedOn}</p>}
        {activity.rows.map((row) => (
          <p key={row.key} className="text-muted-foreground">
            <span className="text-foreground">{row.title}</span>
            {row.why === "" ? null : <span className="line-clamp-3 break-words">{row.why}</span>}
          </p>
        ))}
      </div>
    </>
  );
}

/**
 * tare's autonomy for this conversation: whether its supervisor carries it on when it stops, and
 * what the supervisor did at the last stops. The dial it turns is tare's own, scoped to this
 * conversation's project.
 */
export function TareAutonomyControl({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const autonomy = useTareAutonomy(threadRef);
  const modes = useAtomValue(environmentThreadDetails.quietThreadAtom(threadRef), selectModes);
  if (autonomy === null) return null;

  const { state, level, canSet } = autonomy;
  const own = state.thread?.from === "own";
  const copy = tareAutonomyLevelCopy(m);
  const deciding = tareAutonomyDeciding(autonomy, m);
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
        aria-label={gt`tare autonomy: ${{ level: copy[level].label }}`}
        {...(deciding === null ? {} : { "aria-description": deciding.status })}
        data-tare-autonomy={level}
        data-tare-autonomy-deciding={deciding === null ? undefined : true}
      >
        <InfinityIcon aria-hidden className="size-3.5" />
        <span>{copy[level].label}</span>
        {deciding === null ? null : (
          <span className="text-muted-foreground" role="status">
            {deciding.label}
          </span>
        )}
        <ChevronDownIcon aria-hidden className="size-3.5 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-80">
        {deciding === null ? null : (
          <p className="px-2 py-1.5 text-xs" data-tare-autonomy-deciding-detail>
            {deciding.detail}
          </p>
        )}
        <DropdownMenuRadioGroup
          value={state.dial}
          onValueChange={(value) => {
            if (isLevel(value)) autonomy.setLevel(value);
          }}
        >
          <DropdownMenuLabel>
            <T>tare autonomy, for this project</T>
          </DropdownMenuLabel>
          {TARE_AUTONOMY_LEVELS.map((value) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              closeOnClick
              disabled={!canSet}
              // Choosing the dial's own level changes no value, yet it brings down a conversation
              // that set a higher level for itself.
              onClick={() => {
                if (value === state.dial) autonomy.setLevel(value);
              }}
            >
              <span className="flex flex-col">
                <span>{copy[value].label}</span>
                <span className="text-muted-foreground text-xs">{copy[value].detail}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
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
        <TareAutonomyActivity threadRef={threadRef} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
