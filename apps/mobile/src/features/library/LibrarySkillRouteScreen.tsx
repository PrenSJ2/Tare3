import { useAtomValue } from "@effect/atom-react";
import { tareSkillChange } from "@t3tools/client-runtime/state/tare-capabilities";
import { tareSkillDraftName } from "@t3tools/client-runtime/state/tare-learning";
import {
  tareSkillOffersNote,
  tareSkillRunRows,
  tareSkillRunsNote,
} from "@t3tools/client-runtime/state/tare-skill-runs";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EDITORS } from "@t3tools/contracts/editor";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { tareCapabilitiesEnvironment, tareLibraryEnvironment } from "../../state/tareLibrary";
import { useAtomCommand } from "../../state/use-atom-command";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { DetailFacts, DetailSection } from "./LibraryDetail";
import { SkillDraftActions } from "./LibraryLearning";
import { useCapabilityChangeOutcome } from "./LibraryShelveUnused";
import {
  useSkillKind,
  useSkillRunsLine,
  useSkillUse,
  type LibrarySkillParams,
} from "./libraryPresentation";

/** The last few times a skill ran: the day and the project. tare records no outcome for a run. */
function SkillRunList(props: { readonly environmentId: EnvironmentId; readonly id: string }) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const runs = useEnvironmentQuery(
    tareLibraryEnvironment.skillRuns({
      environmentId: props.environmentId,
      input: { id: props.id },
    }),
  );
  if (runs.data === null) {
    return runs.error === null ? null : (
      <Text className="text-xs text-foreground-muted">{runs.error}</Text>
    );
  }
  return (
    <View>
      {tareSkillRunRows(runs.data.runs, m, locale).map((run) => (
        <View key={run.key} className="flex-row gap-3 py-0.5">
          <Text className="w-28 text-sm text-foreground-muted">{run.day}</Text>
          <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
            {run.project}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** One skill or agent: what it says it is for, how Claude uses it, and how to change that. */
export function LibrarySkillRouteScreen({ route }: StaticScreenProps<LibrarySkillParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const kindLabel = useSkillKind();
  const describeUse = useSkillUse();
  const describeRuns = useSkillRunsLine();
  const m = useMessages();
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
  const shelve = useAtomCommand(tareCapabilitiesEnvironment.shelve);
  const restore = useAtomCommand(tareCapabilitiesEnvironment.restore);
  const canChange = useAtomValue(tareCapabilitiesEnvironment.shelve.permissionAtom(environmentId));
  const changed = useCapabilityChangeOutcome();
  const [changing, setChanging] = useState(false);
  const change = skill === undefined ? null : tareSkillChange(skill);
  const offers = skill === undefined ? "" : describeUse(skill, indexed);
  const action =
    skill === undefined || change === null
      ? null
      : change === "shelve"
        ? {
            label: gt({ context: "verb, puts a skill away" })`Shelve`,
            failed: gt`Could not shelve it`,
            note: gt`Shelving takes it out of what Claude reads on every turn. Agents still find it when a task needs it, and you can restore it here.`,
          }
        : change === "restore"
          ? {
              label: gt({ context: "verb, brings a shelved skill back" })`Restore`,
              failed: gt`Could not restore it`,
              note: gt`Shelved: Claude does not read it until a task calls for it. Restore it to load it in every session again.`,
            }
          : {
              label: gt`Switch plugin on`,
              failed: gt`Could not switch the plugin on`,
              note: gt`Its plugin ${{ plugin: skill.plugin ?? "" }} is switched off. Switching it on brings back everything the plugin has.`,
            };
  const runChange = async () => {
    if (skill === undefined || action === null) return;
    setChanging(true);
    const target = { environmentId, input: { name: skill.id } };
    changed(action.failed, change === "shelve" ? await shelve(target) : await restore(target));
    setChanging(false);
  };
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
            <Text className="text-sm text-foreground-muted">{kindLabel(skill)}</Text>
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
            ]}
          />
          {offers === "" ? null : (
            <DetailSection
              title={gt({ context: "heading, how often a skill was offered to Claude" })`Offers`}
            >
              <Text className="text-sm text-foreground">{offers}</Text>
              <Text className="text-xs text-foreground-muted">{tareSkillOffersNote(m)}</Text>
            </DetailSection>
          )}
          {indexed ? (
            <DetailSection title={gt({ context: "heading, the times a skill ran" })`Runs`}>
              <Text className="text-sm text-foreground">{describeRuns(skill, indexed)}</Text>
              {skill.invocations > 0 ? (
                <SkillRunList environmentId={environmentId} id={skill.id} />
              ) : null}
              <Text className="text-xs text-foreground-muted">{tareSkillRunsNote(m)}</Text>
            </DetailSection>
          ) : (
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
            {action === null ? null : (
              <>
                <Button
                  fullWidth
                  label={action.label}
                  loading={changing}
                  disabled={!canChange}
                  onPress={() => void runChange()}
                />
                <Text className="text-xs text-foreground-muted">{action.note}</Text>
              </>
            )}
          </View>
        </ScreenScrollView>
      )}
    </View>
  );
}
