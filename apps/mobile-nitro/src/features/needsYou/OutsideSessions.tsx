import {
  tareOutsideSessionMeta,
  tareOutsideSessionsHeading,
  tareOutsideSessionsNote,
  tareOutsideSessionTitle,
} from "@t3tools/client-runtime/state/tare-outside-sessions";
import type { TareOutsideSession } from "@t3tools/contracts/tare/outsideSessions";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useTheme } from "../../ui/theme.ts";

/**
 * Claude Code sessions started in a terminal, at the end of Needs you. Listed only: the app cannot
 * type into a terminal it does not hold.
 */
export function OutsideSessionsSection(props: {
  readonly sessions: ReadonlyArray<TareOutsideSession>;
}) {
  const theme = useTheme();
  const m = useMessages();
  if (props.sessions.length === 0) return null;
  return (
    <View>
      <Text
        fontSize={12}
        fontWeight="medium"
        color={theme.muted}
        layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 4 }}
      >
        {tareOutsideSessionsHeading(m).toUpperCase()}
      </Text>
      <Text
        fontSize={14}
        color={theme.muted}
        numberOfLines={0}
        layout={{ paddingLeft: 20, paddingRight: 20, paddingBottom: 4 }}
      >
        {tareOutsideSessionsNote(m)}
      </Text>
      {props.sessions.map((session) => (
        <View key={session.id}>
          <View
            layout={{
              gap: 2,
              paddingLeft: 20,
              paddingRight: 20,
              paddingTop: 12,
              paddingBottom: 12,
            }}
          >
            <Text
              fontSize={12}
              fontWeight="medium"
              color={session.state === "waiting" ? theme.foreground : theme.muted}
              numberOfLines={1}
            >
              {tareOutsideSessionMeta(session, m)}
            </Text>
            <Text fontSize={16} color={theme.foreground} numberOfLines={1}>
              {tareOutsideSessionTitle(session, m)}
            </Text>
            {session.lastMessage === "" ? null : (
              <Text fontSize={14} color={theme.muted} numberOfLines={3}>
                {session.lastMessage}
              </Text>
            )}
          </View>
          <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
        </View>
      ))}
    </View>
  );
}
