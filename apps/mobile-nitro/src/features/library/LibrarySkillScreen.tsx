import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { tareSkillChange } from "@t3tools/client-runtime/state/tare-capabilities";
import { tareSkillKind, tareSkillUse } from "@t3tools/client-runtime/state/tare-library";
import { tareSkillDraftName } from "@t3tools/client-runtime/state/tare-learning";
import {
  tareSkillOffersNote,
  tareSkillRunRows,
  tareSkillRunsLine,
  tareSkillRunsNote,
} from "@t3tools/client-runtime/state/tare-skill-runs";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EDITORS } from "@t3tools/contracts/editor";
import { msg } from "gt-i18n";
import { useState } from "react";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { shellEnvironment } from "../../state/shell.ts";
import {
  libraryEnvironmentsAtom,
  tareCapabilitiesEnvironment,
  tareLibraryEnvironment,
} from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { SkillDraftActions } from "./LibraryLearning.tsx";
import {
  DetailFacts,
  DetailSection,
  DetailText,
  useDecisionOutcome,
  useLibraryQuery,
} from "./LibraryUI.tsx";

/** The last few times a skill ran: the day and the project. tare records no outcome for a run. */
function SkillRunList(props: { readonly environmentId: EnvironmentId; readonly id: string }) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const runs = useLibraryQuery(
    tareLibraryEnvironment.skillRuns({
      environmentId: props.environmentId,
      input: { id: props.id },
    }),
  );
  if (runs.data === null) {
    return runs.error === null ? null : <DetailText tone="muted" text={runs.error} />;
  }
  return (
    <View layout={{ gap: 4 }}>
      {tareSkillRunRows(runs.data.runs, m, locale).map((run) => (
        <View key={run.key} layout={{ flexDirection: "row", gap: 12 }}>
          <Text fontSize={14} color={theme.muted} layout={{ width: 112 }}>
            {run.day}
          </Text>
          <Text fontSize={14} color={theme.foreground} numberOfLines={1} layout={{ flex: 1 }}>
            {run.project}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** apps/mobile's LibrarySkillRouteScreen: what a skill or agent is for and how Claude uses it. */
export function LibrarySkillScreen() {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { environmentId, skillId } = useRoute().params as DetailRoutes["LibrarySkill"];
  const skills = useLibraryQuery(tareLibraryEnvironment.skills({ environmentId, input: {} }));
  const canOpen = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const machine = useAtomValue(libraryEnvironmentsAtom).find(
    (candidate) => candidate.environmentId === environmentId,
  );
  const editor =
    EDITORS.find((candidate) => machine?.availableEditors.includes(candidate.id))?.id ?? null;
  const skill = skills.data?.skills.find((candidate) => candidate.id === skillId);
  const indexed = skills.data?.indexed ?? false;
  const draftName = skill === undefined ? null : tareSkillDraftName(skill);
  const navigation = useNavigation();
  const canChange = useAtomValue(tareCapabilitiesEnvironment.shelve.permissionAtom(environmentId));
  const changed = useDecisionOutcome();
  const [changing, setChanging] = useState(false);
  const change = skill === undefined ? null : tareSkillChange(skill);
  const offers = skill === undefined ? "" : tareSkillUse(skill, indexed, m);
  const action =
    skill === undefined || change === null
      ? null
      : change === "shelve"
        ? {
            label: m(msg({ context: "verb, puts a skill away" })`Shelve`),
            failed: m(msg("Could not shelve it")),
            note: m(
              msg(
                "Shelving takes it out of what Claude reads on every turn. Agents still find it when a task needs it, and you can restore it here.",
              ),
            ),
          }
        : change === "restore"
          ? {
              label: m(msg({ context: "verb, brings a shelved skill back" })`Restore`),
              failed: m(msg("Could not restore it")),
              note: m(
                msg(
                  "Shelved: Claude does not read it until a task calls for it. Restore it to load it in every session again.",
                ),
              ),
            }
          : {
              label: m(msg("Switch plugin on")),
              failed: m(msg("Could not switch the plugin on")),
              note: m(
                msg`Its plugin ${{ plugin: skill.plugin ?? "" }} is switched off. Switching it on brings back everything the plugin has.`,
              ),
            };
  const runChange = async () => {
    if (skill === undefined || action === null) return;
    setChanging(true);
    changed(
      action.failed,
      await runAtomCommand(
        appAtomRegistry,
        change === "shelve"
          ? tareCapabilitiesEnvironment.shelve
          : tareCapabilitiesEnvironment.restore,
        { environmentId, input: { name: skill.id } },
      ),
    );
    setChanging(false);
  };
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{
          text:
            skill?.kind === "agent"
              ? m(msg({ context: "a Claude Code subagent" })`Agent`)
              : m(msg({ context: "a Claude Code skill" })`Skill`),
        }}
      />
      {skills.data === null ? (
        <ListMessage
          icon="brain"
          title={
            skills.error === null ? m(msg("Reading skills…")) : m(msg("Could not read skills"))
          }
          detail={skills.error ?? m(msg("One moment."))}
        />
      ) : skill === undefined ? (
        <ListMessage
          icon="brain"
          title={m(msg("This skill is gone"))}
          detail={m(msg("It was moved or removed since the list was read."))}
        />
      ) : (
        <ScrollPage gap={20} paddingTop={12} paddingBottom={24} paddingHorizontal={20}>
          <View key="heading" layout={{ gap: 4 }}>
            <Text fontSize={14} color={theme.muted} numberOfLines={0}>
              {tareSkillKind(skill, m)}
            </Text>
            <Text fontSize={24} fontWeight="bold" color={theme.foreground} numberOfLines={0}>
              {skill.name}
            </Text>
          </View>
          <Text key="description" fontSize={16} color={theme.secondary} numberOfLines={0}>
            {skill.description || m(msg("No description."))}
          </Text>
          {skill.needsFix ? (
            <View
              key="needs-fix"
              layout={{ padding: 16, borderWidth: 1 }}
              style={{
                background: theme.warningBackground,
                borderColor: theme.warningBorder,
                cornerRadius: 16,
              }}
            >
              <DetailText
                tone="warning"
                text={m(
                  msg(
                    "Claude is offered this and rarely opens it. Its description probably matches the wrong prompts; narrow it to when it really helps.",
                  ),
                )}
              />
            </View>
          ) : null}
          <DetailFacts
            key="facts"
            facts={[
              {
                label: m(msg({ context: "where a skill's file is" })`Where`),
                value: skill.plugin ?? skill.path,
              },
            ]}
          />
          {offers === "" ? null : (
            <DetailSection
              key="offers"
              title={m(
                msg({ context: "heading, how often a skill was offered to Claude" })`Offers`,
              )}
            >
              <DetailText text={offers} />
              <DetailText tone="muted" text={tareSkillOffersNote(m)} />
            </DetailSection>
          )}
          {indexed ? (
            <DetailSection
              key="runs"
              title={m(msg({ context: "heading, the times a skill ran" })`Runs`)}
            >
              <DetailText text={tareSkillRunsLine(skill, indexed, m, locale)} />
              {skill.invocations > 0 ? (
                <SkillRunList environmentId={environmentId} id={skill.id} />
              ) : null}
              <DetailText tone="muted" text={tareSkillRunsNote(m)} />
            </DetailSection>
          ) : (
            <DetailText
              key="unindexed"
              tone="muted"
              text={m(msg("tare has not indexed this machine yet, so use is unknown."))}
            />
          )}
          {draftName === null ? null : (
            <SkillDraftActions
              key="draft"
              environmentId={environmentId}
              name={draftName}
              onDecided={() => {
                if (navigation.canGoBack()) navigation.goBack();
              }}
            />
          )}
          <View key="actions" layout={{ gap: 8 }}>
            {editor === null || machine === undefined ? null : (
              <Button
                fullWidth
                tone={skill.needsFix ? "primary" : "secondary"}
                label={m(msg`Edit on ${{ machine: machine.label }}`)}
                disabled={!canOpen}
                onPress={() =>
                  void runAtomCommand(appAtomRegistry, shellEnvironment.openInEditor, {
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
                  disabled={!canChange || changing}
                  onPress={() => void runChange()}
                />
                <DetailText tone="muted" text={action.note} />
              </>
            )}
          </View>
        </ScrollPage>
      )}
    </View>
  );
}
