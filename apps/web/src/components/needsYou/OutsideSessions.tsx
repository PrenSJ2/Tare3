import { useAtomValue } from "@effect/atom-react";
import {
  tareOutsideSessionMeta,
  tareOutsideSessionsHeading,
  tareOutsideSessionsNote,
  tareOutsideSessionStateLabel,
  tareOutsideSessionTitle,
} from "@t3tools/client-runtime/state/tare-outside-sessions";
import { useMessages } from "gt-react";

import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { tareOutsideSessionsEnvironment } from "~/state/tareOutsideSessions";
import { Badge } from "../ui/badge";

/** The command palette's "Show outside sessions" lands here. */
export const OUTSIDE_SESSIONS_ID = "needs-you-outside-sessions";

/**
 * Claude Code sessions started in a terminal, on the Needs you page. Listed only: Tare3 cannot
 * type into a terminal it does not hold. Nothing shows when there are none.
 */
export function OutsideSessionsSection() {
  const messages = useMessages();
  const sessions = useAtomValue(
    tareOutsideSessionsEnvironment.sessions(useAtomValue(primaryEnvironmentIdAtom)),
  );
  if (sessions.length === 0) return null;
  return (
    <section aria-labelledby={OUTSIDE_SESSIONS_ID} className="flex flex-col">
      <h2
        id={OUTSIDE_SESSIONS_ID}
        className="scroll-mt-4 text-xs font-medium text-muted-foreground"
      >
        {tareOutsideSessionsHeading(messages)}
      </h2>
      <p className="pt-1 text-xs text-muted-foreground">{tareOutsideSessionsNote(messages)}</p>
      <ul>
        {sessions.map((session) => (
          <li key={session.id} className="border-b border-border py-2 last:border-b-0">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {tareOutsideSessionTitle(session, messages)}
              </span>
              {session.state === "waiting" ? (
                <Badge size="sm" variant="warning">
                  {tareOutsideSessionStateLabel(session.state, messages)}
                </Badge>
              ) : null}
              <span className="shrink-0 text-xs text-muted-foreground">
                {session.state === "waiting"
                  ? session.name.trim() === ""
                    ? null
                    : session.project
                  : tareOutsideSessionMeta(session, messages)}
              </span>
            </div>
            {session.lastMessage === "" ? null : (
              <p className="line-clamp-2 pt-0.5 text-xs break-words text-muted-foreground">
                {session.lastMessage}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
