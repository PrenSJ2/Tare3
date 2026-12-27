import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  tareAutonomyActivity,
  tareAutonomyDeciding,
  tareAutonomyFit,
  tareAutonomyLevelCopy,
  tareAutonomyNotes,
  TARE_AUTONOMY_LEVELS,
} from "@t3tools/client-runtime/state/tare-library";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { useTareAutonomy } from "./useTareAutonomy";

/** tare's autonomy for one conversation: the dial for its project, and what the supervisor did. */
export function ThreadAutonomySheet({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly threadId: ThreadId }>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const autonomy = useTareAutonomy(route.params);
  const decisions = useAtomValue(
    tareLibraryEnvironment.autonomyDecisions({ environmentId, input: { threadId } }),
  );
  const copy = tareAutonomyLevelCopy(m);
  const deciding = autonomy === null ? null : tareAutonomyDeciding(autonomy, m);
  const notes =
    autonomy === null
      ? []
      : tareAutonomyNotes(
          {
            own: autonomy.state.thread?.from === "own",
            fit: tareAutonomyFit({
              level: autonomy.level,
              runtimeMode: autonomy.thread.runtimeMode,
              interactionMode: autonomy.thread.interactionMode,
            }),
          },
          m,
        );
  const dialFooter = [deciding?.detail, ...notes].filter(Boolean).join("\n\n");
  const activity = tareAutonomyActivity(
    AsyncResult.getOrElse(decisions, () => null),
    m,
  );

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt`tare autonomy`} onClose={() => navigation.goBack()} />
      <ScreenContent>
        <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}>
          {autonomy === null ? (
            <Text className="pt-6 text-center text-sm text-foreground-muted">
              {gt`Nothing carries this conversation on.`}
            </Text>
          ) : (
            <ListSection
              title={gt`tare autonomy, for this project`}
              {...(dialFooter === "" ? {} : { footer: dialFooter })}
            >
              {TARE_AUTONOMY_LEVELS.map((level) => (
                <ListActionRow
                  key={level}
                  icon={autonomy.state.dial === level ? "checkmark" : "circle"}
                  label={copy[level].label}
                  description={copy[level].detail}
                  disabled={!autonomy.canSet}
                  onPress={() => autonomy.setLevel(level)}
                />
              ))}
            </ListSection>
          )}
          {activity.carriedOn === null && activity.rows.length === 0 ? null : (
            <ListSection
              title={gt`What the supervisor did`}
              {...(activity.carriedOn === null ? {} : { footer: activity.carriedOn })}
            >
              {activity.rows.map((row) => (
                <View key={row.key} className="gap-1 px-4 py-3">
                  <Text textRole="body" className="text-foreground">
                    {row.title}
                  </Text>
                  {row.why === "" ? null : (
                    <Text selectable className="text-sm text-foreground-muted">
                      {row.why}
                    </Text>
                  )}
                </View>
              ))}
            </ListSection>
          )}
        </SheetScrollView>
      </ScreenContent>
    </View>
  );
}
