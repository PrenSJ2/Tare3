import { tareSkillDraftName } from "@t3tools/client-runtime/state/tare-learning";
import { AuthOrchestrationOperateScope, EDITORS, EnvironmentId } from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { useAtomCommand } from "../../state/use-atom-command";
import { DetailFacts } from "./LibraryDetail";
import { SkillDraftActions } from "./LibraryLearning";
import {
  useLibraryDay,
  useSkillKind,
  useSkillUse,
  type LibrarySkillParams,
} from "./libraryPresentation";

/** One skill or agent: what it says it is for, how Claude uses it, and how to change that. */
export function LibrarySkillRouteScreen({ route }: StaticScreenProps<LibrarySkillParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const kindLabel = useSkillKind();
  const describeUse = useSkillUse();
  const day = useLibraryDay();
  const skills = useEnvironmentQuery(tareLibraryEnvironment.skills({ environmentId, input: {} }));
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const canOpen = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { environments } = useEnvironments();
  const machine = environments.find((candidate) => candidate.environmentId === environmentId);
  const availableEditors = machine?.serverConfig?.availableEditors ?? [];
  const editor = EDITORS.find((candidate) => availableEditors.includes(candidate.id))?.id ?? null;
  const skill = skills.data?.skills.find((candidate) => candidate.id === route.params.skillId);
  const indexed = skills.data?.indexed ?? false;
  const draftName = skill === undefined ? null : tareSkillDraftName(skill);
  const copy = (command: string) =>
    void Clipboard.setStringAsync(command).catch(() =>
      Dialog.alert(gt`Could not copy`, gt`Type ${{ command }} instead.`),
    );
  // The Python tare moves skills through its own vault, so the phone hands over its command.
  const command =
    skill === undefined
      ? null
      : skill.state === "shelved"
        ? {
            // oxlint-disable-next-line t3code/no-untranslated-copy -- a shell command
            text: `tare activate ${skill.name}`,
            note: gt`Bring it back with ${{ command: `tare activate ${skill.name}` }} in a terminal on that machine.`,
          }
        : skill.state === "live" && skill.origin !== "plugin"
          ? {
              // oxlint-disable-next-line t3code/no-untranslated-copy -- a shell command
              text: "tare vault",
              note: gt`${{ command: "tare vault" }} shows which skills Claude never uses and would be shelved; add ${{ flag: "--apply" }} to shelve them. tare finds shelved skills when they are needed.`,
            }
          : null;
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={
          skill?.kind === "agent"
            ? gt({ context: "a Claude Code subagent" })`Agent`
            : gt({ context: "a Claude Code skill" })`Skill`
        }
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {skills.data === null ? (
        <EmptyState
          variant="plain"
          title={skills.error === null ? gt`Reading skills…` : gt`Could not read skills`}
          detail={skills.error ?? gt`One moment.`}
        />
      ) : skill === undefined ? (
        <EmptyState
          variant="plain"
          title={gt`This skill is gone`}
          detail={gt`It was moved or removed since the list was read.`}
        />
      ) : (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-5 px-5 pt-3"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          <View className="gap-1">
            <Text className="text-sm text-foreground-muted">
              {[kindLabel(skill), describeUse(skill, indexed)].filter(Boolean).join(" · ")}
            </Text>
            <Text className="font-t3-bold text-2xl text-foreground">{skill.name}</Text>
          </View>
          <Text className="text-base leading-normal text-foreground-secondary">
            {skill.description || gt`No description.`}
          </Text>
          {skill.needsFix ? (
            <View className="rounded-2xl border border-warning-border bg-warning p-4">
              <Text className="text-sm text-warning-foreground">
                {gt`Claude is offered this and rarely opens it. Its description probably matches the wrong prompts; narrow it to when it really helps.`}
              </Text>
            </View>
          ) : null}
          <DetailFacts
            facts={[
              {
                label: gt({ context: "where a skill's file is" })`Where`,
                value: skill.plugin ?? skill.path,
              },
              ...(indexed
                ? [
                    {
                      label: gt`Last used`,
                      value: skill.lastUsed
                        ? day(skill.lastUsed.slice(0, 10))
                        : gt({ context: "a skill was last used" })`never`,
                    },
                  ]
                : []),
            ]}
          />
          {indexed ? null : (
            <Text className="text-xs text-foreground-muted">
              {gt`tare has not indexed this machine yet, so use is unknown.`}
            </Text>
          )}
          {draftName === null ? null : (
            <SkillDraftActions
              environmentId={environmentId}
              name={draftName}
              onDecided={() => {
                if (navigation.canGoBack()) navigation.goBack();
              }}
            />
          )}
          <View className="gap-2">
            {editor === null || machine === undefined ? null : (
              <Button
                fullWidth
                tone={skill.needsFix ? "primary" : "secondary"}
                label={gt`Edit on ${{ machine: machine.label }}`}
                disabled={!canOpen}
                onPress={() =>
                  void openInEditor({
                    environmentId,
                    input: { cwd: skill.path, position: {}, editor },
                  })
                }
              />
            )}
            {command === null ? null : (
              <>
                <Button fullWidth label={gt`Copy command`} onPress={() => copy(command.text)} />
                <Text className="text-xs text-foreground-muted">{command.note}</Text>
              </>
            )}
          </View>
        </ScreenScrollView>
      )}
    </View>
  );
}
