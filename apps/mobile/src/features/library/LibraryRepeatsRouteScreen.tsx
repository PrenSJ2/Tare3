import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { tareLintPlace, tareMemoryLintIsClean } from "@t3tools/client-runtime/state/tare-memory";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type TareMemoryLintGroup } from "@t3tools/contracts/tare/memory";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { tareMemoryEnvironment } from "../../state/tareMemory";
import { useAtomCommand } from "../../state/use-atom-command";
import type { LibraryEnvironmentParams } from "./libraryPresentation";

/** Files one repeated rule as a preference for every project, and says what became of it. */
function ProposeRepeat(props: {
  readonly environmentId: EnvironmentId;
  readonly group: TareMemoryLintGroup;
}) {
  const gt = useGT();
  const m = useMessages();
  const propose = useAtomCommand(tareMemoryEnvironment.proposePromotions, {
    reportFailure: false,
  });
  const canPropose = useAtomValue(
    tareMemoryEnvironment.proposePromotions.permissionAtom(props.environmentId),
  );
  const [state, setState] = useState<"idle" | "busy" | "filed" | "known">("idle");
  if (state === "filed" || state === "known") {
    return (
      <Text className="text-xs text-foreground-muted">
        {state === "filed"
          ? gt({ context: "a proposal was filed for this repeated rule" })`Proposed`
          : gt`Already saved or waiting`}
      </Text>
    );
  }
  if (!canPropose) return null;
  return (
    <View className="self-start">
      <Button
        label={gt({
          context: "button, file a repeated rule as a proposal for every project",
        })`Propose`}
        loading={state === "busy"}
        onPress={async () => {
          if (state === "busy") return;
          setState("busy");
          const filed = await propose({
            environmentId: props.environmentId,
            input: { keys: [props.group.key] },
          });
          if (filed._tag === "Success") {
            return setState(filed.value.filed.length > 0 ? "filed" : "known");
          }
          setState("idle");
          if (isAtomCommandInterrupted(filed)) return;
          const failure = squashAtomCommandFailure(filed);
          Dialog.alert(
            gt`Propose`,
            (failure instanceof Error ? errorDisplayMessage(failure, m) : null) ??
              gt`An error occurred.`,
          );
        }}
      />
    </View>
  );
}

function Section(props: {
  readonly title: string;
  readonly count: number;
  readonly groups: ReadonlyArray<TareMemoryLintGroup>;
  /** Set for the repeats: each can be proposed, on this machine. */
  readonly proposeIn?: EnvironmentId;
  /** The copies differ in what they say, so each is shown in its own words. */
  readonly eachText?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.count === 0) return null;
  return (
    <View className="gap-2">
      <Text className="font-t3-medium text-xs text-foreground-muted">
        {props.title} · {props.count}
      </Text>
      {props.groups.map((group) => (
        <View
          key={group.entries.map((entry) => entry.ref).join("\n")}
          className="gap-2 rounded-xl bg-subtle p-3"
        >
          {props.eachText ? null : (
            <Text className="text-sm text-foreground">{group.entries[0]?.text}</Text>
          )}
          <View className="gap-1">
            {group.entries.map((entry) => (
              <View key={entry.ref}>
                {props.eachText ? (
                  <Text className="text-sm text-foreground">{entry.text}</Text>
                ) : null}
                <Text className="text-xs text-foreground-muted">{tareLintPlace(entry, m)}</Text>
              </View>
            ))}
          </View>
          {props.proposeIn ? <ProposeRepeat environmentId={props.proposeIn} group={group} /> : null}
        </View>
      ))}
      {props.count > props.groups.length ? (
        <Text className="text-xs text-foreground-muted">
          {gt`${{ count: props.count - props.groups.length }} more not shown.`}
        </Text>
      ) : null}
    </View>
  );
}

/** The check across every place a rule is written down: repeats, doubles and contradictions. */
export function LibraryRepeatsRouteScreen({ route }: StaticScreenProps<LibraryEnvironmentParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const lint = useEnvironmentQuery(tareMemoryEnvironment.lint({ environmentId, input: {} }));
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt`Check for repeats`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {lint.data === null ? (
        <EmptyState
          variant="plain"
          title={lint.error === null ? gt`Reading every rule…` : gt`Could not check for repeats`}
          detail={lint.error ?? gt`One moment.`}
          {...(lint.error === null ? {} : { actionLabel: gt`Retry`, onAction: lint.refresh })}
        />
      ) : tareMemoryLintIsClean(lint.data) ? (
        <EmptyState
          variant="plain"
          title={gt`Nothing repeated`}
          detail={gt`No rule is repeated across projects, and none contradict each other.`}
        />
      ) : (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-5 px-5 pt-3"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          <Text className="text-sm text-foreground-muted">
            {gt`Rules written down in more than one place: tare's memory, Claude's own memory and your CLAUDE.md files. Nothing here changes a file.`}
          </Text>
          <Section
            title={gt`Said in several projects, and nowhere for all of them`}
            count={lint.data.repeatCount}
            groups={lint.data.repeats}
            proposeIn={environmentId}
          />
          <Section
            title={gt`Said twice in the same place`}
            count={lint.data.twiceCount}
            groups={lint.data.twice}
          />
          <Section
            title={gt`About the same thing, and one says not to`}
            count={lint.data.conflictCount}
            groups={lint.data.conflicts}
            eachText
          />
        </ScreenScrollView>
      )}
    </View>
  );
}
