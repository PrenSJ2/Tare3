import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  tareShelveKeptReason,
  tareShelveOutcome,
  tareShelvePlanView,
} from "@t3tools/client-runtime/state/tare-capabilities";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, part, plural } from "gt-i18n";
import { useState } from "react";
import { View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { tareCapabilitiesEnvironment } from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { showAlert } from "../../ui/uikit.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import {
  DetailText,
  LibraryGroupHeader,
  LibraryRow,
  useDecisionOutcome,
  useLibraryQuery,
} from "./LibraryUI.tsx";

/**
 * apps/mobile's LibraryShelveUnused: which never-used skills a sweep would shelve, which it
 * keeps and why, and the sweep itself. Rows for the Library's page.
 */
export function LibraryShelveUnused(props: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const { environmentId } = props;
  const m = useMessages();
  const plan = useLibraryQuery(
    tareCapabilitiesEnvironment.shelvePlan({ environmentId, input: {} }),
  );
  const canChange = useAtomValue(tareCapabilitiesEnvironment.shelve.permissionAtom(environmentId));
  const changed = useDecisionOutcome();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const view = plan.data === null ? null : tareShelvePlanView(plan.data);
  const picked = view === null ? [] : view.unused.filter((item) => !left.has(item.id));
  const shelve = async () => {
    setBusy(true);
    const outcome = await runAtomCommand(
      appAtomRegistry,
      tareCapabilitiesEnvironment.applyShelvePlan,
      { environmentId, input: { ids: picked.map((item) => item.id) } },
    );
    setBusy(false);
    if (outcome._tag !== "Success") {
      changed(m(msg("Could not shelve the skills")), outcome);
      return;
    }
    const { shelved, failed } = tareShelveOutcome(outcome.value);
    if (failed.length > 0) {
      void showAlert(
        m(
          msg`${plural(
            { count: shelved },
            {
              one: part`Shelved ${{ count: shelved }} skill`,
              other: part`Shelved ${{ count: shelved }} skills`,
            },
          )}`,
        ),
        m(msg`Could not shelve ${{ names: failed.map((item) => item.name).join(", ") }}`),
      );
    }
    props.onClose();
  };
  const note = (key: string, text: string) => (
    <View key={key} layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 16 }}>
      <DetailText text={text} />
    </View>
  );
  return [
    <View key="intro" layout={{ paddingLeft: 20, paddingRight: 20, paddingTop: 16 }}>
      <DetailText
        tone="muted"
        text={m(
          msg(
            "Shelving takes a skill out of what Claude reads on every turn. Nothing is deleted: agents still find a shelved skill when a task needs it, and you can restore any of them here.",
          ),
        )}
      />
    </View>,
    plan.data === null || view === null ? (
      <ListMessage
        key="state"
        icon="brain"
        title={
          plan.error === null
            ? m(msg("Checking which skills were never used…"))
            : m(msg("Could not check the skills"))
        }
        detail={plan.error ?? m(msg("One moment."))}
        {...(plan.error === null ? {} : { actionLabel: m(msg("Retry")), onAction: plan.refresh })}
      />
    ) : !plan.data.usageEvidence ? (
      note(
        "no-evidence",
        m(
          msg(
            "tare has not seen any skill used on this machine yet, so it cannot tell which ones you do without. Nothing is shelved until it has.",
          ),
        ),
      )
    ) : view.unused.length === 0 ? (
      note(
        "nothing",
        m(msg("Nothing to shelve: every skill here is used, or something you use calls it.")),
      )
    ) : (
      [
        <LibraryGroupHeader
          key="unused"
          title={m(
            msg`Never used · about ${{ tokens: view.tokens.toLocaleString() }} tokens on every turn`,
          )}
          count={picked.length}
          asking={false}
        />,
        ...view.unused.map((item) => (
          <LibraryRow
            key={`unused:${item.id}`}
            title={item.name}
            line={
              left.has(item.id)
                ? m(msg("Left where it is. Tap to shelve it."))
                : m(msg("Will be shelved. Tap to leave it."))
            }
            onPress={() => {
              if (busy) return;
              const next = new Set(left);
              if (!next.delete(item.id)) next.add(item.id);
              setLeft(next);
            }}
          />
        )),
      ]
    ),
    plan.data?.usageEvidence && view !== null && view.kept.length > 0
      ? [
          <LibraryGroupHeader
            key="kept"
            title={m(msg("Never used, and kept"))}
            count={view.kept.length}
            asking={false}
          />,
          ...view.kept.map((item) => (
            <LibraryRow
              key={`kept:${item.id}`}
              title={item.name}
              line={tareShelveKeptReason(item, m)}
              onPress={() => {}}
            />
          )),
        ]
      : null,
    <View key="actions" layout={{ gap: 8, paddingLeft: 20, paddingRight: 20, paddingTop: 20 }}>
      {plan.data?.usageEvidence && view !== null && view.unused.length > 0 ? (
        <Button
          fullWidth
          tone="primary"
          disabled={!canChange || busy || picked.length === 0}
          label={m(
            msg`${plural(
              { count: picked.length },
              {
                "=0": "Shelve",
                one: part`Shelve ${{ count: picked.length }} skill`,
                other: part`Shelve ${{ count: picked.length }} skills`,
              },
            )}`,
          )}
          onPress={() => void shelve()}
        />
      ) : null}
      <Button
        fullWidth
        tone="text"
        label={m(msg("Cancel"))}
        disabled={busy}
        onPress={props.onClose}
      />
    </View>,
  ];
}
