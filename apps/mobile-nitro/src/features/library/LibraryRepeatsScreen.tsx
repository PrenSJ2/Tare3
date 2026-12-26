import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { tareLintPlace, tareMemoryLintIsClean } from "@t3tools/client-runtime/state/tare-memory";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TareMemoryLintGroup } from "@t3tools/contracts/tare/memory";
import { msg } from "gt-i18n";
import { useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { tareMemoryEnvironment } from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { DetailSection, DetailText, useDecisionOutcome, useLibraryQuery } from "./LibraryUI.tsx";

/** Files one repeated rule as a preference for every project, and says what became of it. */
function ProposeRepeat(props: {
  readonly environmentId: EnvironmentId;
  readonly group: TareMemoryLintGroup;
}) {
  const m = useMessages();
  const decided = useDecisionOutcome();
  const canPropose = useAtomValue(
    tareMemoryEnvironment.proposePromotions.permissionAtom(props.environmentId),
  );
  const [state, setState] = useState<"idle" | "busy" | "filed" | "known">("idle");
  const label = m(
    msg({ context: "button, file a repeated rule as a proposal for every project" })`Propose`,
  );
  if (state === "filed" || state === "known") {
    return (
      <DetailText
        tone="muted"
        text={
          state === "filed"
            ? m(msg({ context: "a proposal was filed for this repeated rule" })`Proposed`)
            : m(msg("Already saved or waiting"))
        }
      />
    );
  }
  if (!canPropose) return null;
  return (
    <Button
      compact
      label={label}
      disabled={state === "busy"}
      onPress={async () => {
        if (state === "busy") return;
        setState("busy");
        const filed = await runAtomCommand(
          appAtomRegistry,
          tareMemoryEnvironment.proposePromotions,
          { environmentId: props.environmentId, input: { keys: [props.group.key] } },
          { reportFailure: false },
        );
        if (filed._tag === "Success") {
          setState(filed.value.filed.length > 0 ? "filed" : "known");
          return;
        }
        setState("idle");
        decided(label, filed);
      }}
    />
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
  const theme = useTheme();
  const m = useMessages();
  if (props.count === 0) return null;
  return (
    <DetailSection title={`${props.title} · ${props.count}`}>
      <View layout={{ gap: 8 }}>
        {props.groups.map((group) => (
          <View
            key={group.entries.map((entry) => entry.ref).join("\n")}
            layout={{ gap: 8, padding: 12 }}
            style={{ background: theme.groupedCard, cornerRadius: 12 }}
          >
            {props.eachText === true ? null : <DetailText text={group.entries[0]?.text ?? ""} />}
            <View layout={{ gap: 4 }}>
              {group.entries.map((entry) => (
                <View key={entry.ref}>
                  {props.eachText === true ? <DetailText text={entry.text} /> : null}
                  <DetailText tone="muted" text={tareLintPlace(entry, m)} />
                </View>
              ))}
            </View>
            {props.proposeIn === undefined ? null : (
              <View layout={{ flexDirection: "row" }}>
                <ProposeRepeat environmentId={props.proposeIn} group={group} />
              </View>
            )}
          </View>
        ))}
        {props.count > props.groups.length ? (
          <DetailText
            tone="muted"
            text={m(msg`${{ count: props.count - props.groups.length }} more not shown.`)}
          />
        ) : null}
      </View>
    </DetailSection>
  );
}

/** apps/mobile's LibraryRepeatsRouteScreen: rules repeated, doubled or contradicted across stores. */
export function LibraryRepeatsScreen() {
  const theme = useTheme();
  const m = useMessages();
  const { environmentId } = useRoute().params as DetailRoutes["LibraryRepeats"];
  const lint = useLibraryQuery(tareMemoryEnvironment.lint({ environmentId, input: {} }));
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(msg("Check for repeats")) }} />
      {lint.data === null ? (
        <ListMessage
          icon="brain"
          title={
            lint.error === null
              ? m(msg("Reading every rule…"))
              : m(msg("Could not check for repeats"))
          }
          detail={lint.error ?? m(msg("One moment."))}
          {...(lint.error === null ? {} : { actionLabel: m(msg("Retry")), onAction: lint.refresh })}
        />
      ) : tareMemoryLintIsClean(lint.data) ? (
        <ListMessage
          icon="brain"
          title={m(msg("Nothing repeated"))}
          detail={m(msg("No rule is repeated across projects, and none contradict each other."))}
        />
      ) : (
        <ScrollPage lazy paddingTop={12} paddingBottom={24} paddingHorizontal={20}>
          <View layout={{ gap: 20 }}>
            <DetailText
              tone="muted"
              text={m(
                msg(
                  "Rules written down in more than one place: tare's memory, Claude's own memory and your CLAUDE.md files. Nothing here changes a file.",
                ),
              )}
            />
            <Section
              title={m(msg("Said in several projects, and nowhere for all of them"))}
              count={lint.data.repeatCount}
              groups={lint.data.repeats}
              proposeIn={environmentId}
            />
            <Section
              title={m(msg("Said twice in the same place"))}
              count={lint.data.twiceCount}
              groups={lint.data.twice}
            />
            <Section
              title={m(msg("About the same thing, and one says not to"))}
              count={lint.data.conflictCount}
              groups={lint.data.conflicts}
              eachText
            />
          </View>
        </ScrollPage>
      )}
    </View>
  );
}
