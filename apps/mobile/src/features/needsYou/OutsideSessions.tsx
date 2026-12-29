import {
  tareOutsideSessionMeta,
  tareOutsideSessionsHeading,
  tareOutsideSessionsNote,
  tareOutsideSessionTitle,
} from "@t3tools/client-runtime/state/tare-outside-sessions";
import type { TareOutsideSession } from "@t3tools/contracts/tare/outsideSessions";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

/**
 * Claude Code sessions started in a terminal, at the end of Needs you. Listed only: the app cannot
 * type into a terminal it does not hold.
 */
export function OutsideSessionsSection(props: {
  readonly sessions: ReadonlyArray<TareOutsideSession>;
}) {
  const m = useMessages();
  if (props.sessions.length === 0) return null;
  return (
    <>
      <Text className="px-5 pb-1 pt-5 font-t3-medium text-xs uppercase tracking-[1.1px] text-foreground-muted">
        {tareOutsideSessionsHeading(m)}
      </Text>
      <Text className="px-5 pb-1 text-sm text-foreground-muted">{tareOutsideSessionsNote(m)}</Text>
      {props.sessions.map((session) => (
        <View key={session.id} className="gap-0.5 border-b border-border-subtle px-5 py-3">
          <Text
            numberOfLines={1}
            className={cn(
              "font-t3-medium text-xs",
              session.state === "waiting" ? "text-foreground" : "text-foreground-muted",
            )}
          >
            {tareOutsideSessionMeta(session, m)}
          </Text>
          <Text numberOfLines={1} className="text-base leading-snug text-foreground">
            {tareOutsideSessionTitle(session, m)}
          </Text>
          {session.lastMessage === "" ? null : (
            <Text numberOfLines={3} className="text-sm text-foreground-muted">
              {session.lastMessage}
            </Text>
          )}
        </View>
      ))}
    </>
  );
}
