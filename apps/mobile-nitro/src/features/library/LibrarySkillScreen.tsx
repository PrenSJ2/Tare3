import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  formatTareLibraryDay,
  tareSkillKind,
  tareSkillUse,
} from "@t3tools/client-runtime/state/tare-library";
import { tareSkillDraftName } from "@t3tools/client-runtime/state/tare-learning";
import { AuthOrchestrationOperateScope, EDITORS } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { copyText } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { shellEnvironment } from "../../state/shell.ts";
import { libraryEnvironmentsAtom, tareLibraryEnvironment } from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { SkillDraftActions } from "./LibraryLearning.tsx";
import { DetailFacts, DetailText, useLibraryQuery } from "./LibraryUI.tsx";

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
  // The Python tare moves skills through its own vault, so the phone hands over its command.
  const command =
    skill === undefined
      ? null
      : skill.state === "shelved"
        ? {
            // oxlint-disable-next-line t3code/no-untranslated-copy -- a shell command
            text: `tare activate ${skill.name}`,
            note: m(
              msg`Bring it back with ${{ command: `tare activate ${skill.name}` }} in a terminal on that machine.`,
            ),
          }
        : skill.state === "live" && skill.origin !== "plugin"
          ? {
              // oxlint-disable-next-line t3code/no-untranslated-copy -- a shell command
              text: "tare vault",
              note: m(
                msg`${{ command: "tare vault" }} shows which skills Claude never uses and would be shelved; add ${{ flag: "--apply" }} to shelve them. tare finds shelved skills when they are needed.`,
              ),
            }
          : null;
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
              {[tareSkillKind(skill, m), tareSkillUse(skill, indexed, m)]
                .filter(Boolean)
                .join(" · ")}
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
              ...(indexed
                ? [
                    {
                      label: m(msg("Last used")),
                      value: skill.lastUsed
                        ? formatTareLibraryDay(skill.lastUsed.slice(0, 10), locale)
                        : m(msg({ context: "a skill was last used" })`never`),
                    },
                  ]
                : []),
            ]}
          />
          {indexed ? null : (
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
            {command === null ? null : (
              <>
                <Button
                  fullWidth
                  label={m(msg("Copy command"))}
                  onPress={() => copyText(command.text)}
                />
                <DetailText tone="muted" text={command.note} />
              </>
            )}
          </View>
        </ScrollPage>
      )}
    </View>
  );
}
