import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  tareShelveKeptReason,
  tareShelveOutcome,
  tareShelvePlanView,
} from "@t3tools/client-runtime/state/tare-capabilities";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useEnvironmentQuery } from "../../state/query";
import { tareCapabilitiesEnvironment } from "../../state/tareLibrary";
import { useAtomCommand } from "../../state/use-atom-command";

/** A refused change says why: the server's reason (pinned, a name in the way) is the useful part. */
export function useCapabilityChangeOutcome() {
  const gt = useGT();
  const m = useMessages();
  return (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        title,
        (error instanceof Error ? errorDisplayMessage(error, m) : null) ?? gt`An error occurred.`,
      );
    }
    return false;
  };
}

function SectionTitle(props: { readonly children: string }) {
  return (
    <Text className="px-5 pb-1 pt-5 font-t3-medium text-xs uppercase tracking-wide text-foreground-muted">
      {props.children}
    </Text>
  );
}

/** Which never-used skills a sweep would shelve, which it keeps and why, and the sweep itself. */
export function LibraryShelveUnused(props: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const plan = useEnvironmentQuery(
    tareCapabilitiesEnvironment.shelvePlan({ environmentId, input: {} }),
  );
  const apply = useAtomCommand(tareCapabilitiesEnvironment.applyShelvePlan);
  const canChange = useAtomValue(tareCapabilitiesEnvironment.shelve.permissionAtom(environmentId));
  const changed = useCapabilityChangeOutcome();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const intro = (
    <Text className="px-5 pt-4 text-sm leading-normal text-foreground-secondary">
      {gt`Shelving takes a skill out of what Claude reads on every turn. Nothing is deleted: agents still find a shelved skill when a task needs it, and you can restore any of them here.`}
    </Text>
  );
  const cancel = (
    <Button fullWidth tone="text" label={gt`Cancel`} disabled={busy} onPress={props.onClose} />
  );
  if (plan.data === null) {
    return (
      <View>
        {intro}
        <EmptyState
          variant="plain"
          title={
            plan.error === null
              ? gt`Checking which skills were never used…`
              : gt`Could not check the skills`
          }
          detail={plan.error ?? gt`One moment.`}
          {...(plan.error === null ? {} : { actionLabel: gt`Retry`, onAction: plan.refresh })}
        />
        <View className="px-5">{cancel}</View>
      </View>
    );
  }
  const view = tareShelvePlanView(plan.data);
  const picked = view.unused.filter((item) => !left.has(item.id));
  const shelve = async () => {
    setBusy(true);
    const outcome = await apply({ environmentId, input: { ids: picked.map((item) => item.id) } });
    setBusy(false);
    if (outcome._tag !== "Success") {
      changed(gt`Could not shelve the skills`, outcome);
      return;
    }
    const { shelved, failed } = tareShelveOutcome(outcome.value);
    if (failed.length > 0) {
      Dialog.alert(
        gt`${plural(
          { count: shelved },
          {
            one: part`Shelved ${{ count: shelved }} skill`,
            other: part`Shelved ${{ count: shelved }} skills`,
          },
        )}`,
        gt`Could not shelve ${{ names: failed.map((item) => item.name).join(", ") }}`,
      );
    }
    props.onClose();
  };
  return (
    <View>
      {intro}
      {!plan.data.usageEvidence ? (
        <Text className="px-5 pt-4 text-base leading-normal text-foreground">
          {gt`tare has not seen any skill used on this machine yet, so it cannot tell which ones you do without. Nothing is shelved until it has.`}
        </Text>
      ) : view.unused.length === 0 ? (
        <Text className="px-5 pt-4 text-base leading-normal text-foreground">
          {gt`Nothing to shelve: every skill here is used, or something you use calls it.`}
        </Text>
      ) : (
        <>
          <SectionTitle>
            {gt`Never used · about ${{ tokens: view.tokens.toLocaleString() }} tokens on every turn`}
          </SectionTitle>
          {view.unused.map((item) => (
            <View
              key={item.id}
              className="flex-row items-center gap-3 border-b border-border-subtle px-5 py-2"
            >
              <Text className="flex-1 text-base text-foreground" numberOfLines={2}>
                {item.name}
              </Text>
              <ThemedSwitch
                accessibilityLabel={gt`Shelve ${{ name: item.name }}`}
                disabled={busy}
                value={!left.has(item.id)}
                onValueChange={(on) => {
                  const next = new Set(left);
                  if (on) next.delete(item.id);
                  else next.add(item.id);
                  setLeft(next);
                }}
              />
            </View>
          ))}
        </>
      )}
      {plan.data.usageEvidence && view.kept.length > 0 ? (
        <>
          <SectionTitle>{gt`Never used, and kept`}</SectionTitle>
          {view.kept.map((item) => (
            <View key={item.id} className="gap-1 border-b border-border-subtle px-5 py-3">
              <Text className="text-base text-foreground" numberOfLines={2}>
                {item.name}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                {tareShelveKeptReason(item, m)}
              </Text>
            </View>
          ))}
        </>
      ) : null}
      <View className="gap-2 px-5 pt-5">
        {plan.data.usageEvidence && view.unused.length > 0 ? (
          <Button
            fullWidth
            tone="primary"
            loading={busy}
            disabled={!canChange || picked.length === 0}
            label={gt`${plural(
              { count: picked.length },
              {
                "=0": "Shelve",
                one: part`Shelve ${{ count: picked.length }} skill`,
                other: part`Shelve ${{ count: picked.length }} skills`,
              },
            )}`}
            onPress={() => void shelve()}
          />
        ) : null}
        {cancel}
      </View>
    </View>
  );
}
