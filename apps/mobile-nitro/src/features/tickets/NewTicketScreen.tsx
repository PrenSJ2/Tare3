import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { ticketSourceName } from "@t3tools/client-runtime/state/tickets";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, TextInput, type TextInputRef, View } from "nitro-ui-renderer";
import { useRef, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { commandError, issues, mergedIssueLists } from "../../state/forge.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { Switch } from "../../ui/Switch.tsx";
import { useTheme } from "../../ui/theme.ts";
import { dismissKeyboard } from "../../ui/uikit.ts";
import { startTicketConversation } from "./ticketActions.ts";

// Module-level, so the field is focused when it mounts and not again on each render.
function focusOnMount(input: TextInputRef | null) {
  input?.focus();
}

/** Files a ticket in a project's tracker: a title and, if there is one yet, a brief. */
export function NewTicketScreen() {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const params = useRoute().params as DetailRoutes["NewTicket"];
  const { environmentId } = params;
  const scope = {
    projectId: params.projectId,
    tracker: IssueTrackerKind.make(params.tracker),
    ...(params.host ? { host: params.host } : {}),
    scope: params.scope,
  };
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [startNow, setStartNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const trimmed = title.trim();
  const source = ticketSourceName(params.tracker);
  const destination =
    source === null
      ? m(msg`Kept in ${{ project: params.projectTitle }}`)
      : m(msg`Goes to ${{ source }} · ${{ scope: params.scope }}`);

  const submit = async () => {
    if (trimmed === "" || inFlight.current) return;
    inFlight.current = true;
    dismissKeyboard();
    setBusy(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      issues.create,
      {
        environmentId,
        input: { ...scope, title: trimmed, body: brief, labels: [], assignees: [] },
      },
      { reportFailure: false },
    );
    if (result._tag !== "Success") {
      inFlight.current = false;
      setBusy(false);
      setError(commandError(result, m) ?? m(msg("The tracker refused it.")));
      return;
    }
    mergedIssueLists.refreshEnvironment(appAtomRegistry, environmentId);
    navigation.goBack();
    if (!startNow) return;
    const detail = await executeAtomQuery(
      appAtomRegistry,
      issues.detail({ environmentId, input: { ...scope, key: result.value.key } }),
      { reportFailure: false },
    );
    if (detail._tag !== "Success") return;
    await startTicketConversation({ navigation, environmentId, ticket: detail.value });
  };

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(msg("New ticket")), subtitle: destination }} />
      <ScrollPage lazy gap={12} paddingTop={16} paddingBottom={24} paddingHorizontal={16}>
        <View
          key="title"
          layout={{ paddingLeft: 16, paddingRight: 16 }}
          style={{ background: theme.groupedCard, cornerRadius: 20 }}
        >
          <TextInput
            placeholder={m(msg({ context: "a ticket's title" })`Title`)}
            onTextChanged={(change) => setTitle(change.text)}
            ref={focusOnMount}
            layout={{ height: 48 }}
          />
        </View>
        <View
          key="brief"
          layout={{ paddingLeft: 16, paddingRight: 16, paddingTop: 8 }}
          style={{ background: theme.groupedCard, cornerRadius: 20 }}
        >
          <TextInput
            multiline
            placeholder={m(msg("Brief for the agent: what done looks like"))}
            onTextChanged={(change) => setBrief(change.text)}
            layout={{ minHeight: 144 }}
          />
        </View>
        <View
          key="start"
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingLeft: 4,
            paddingRight: 4,
          }}
        >
          <Text fontSize={14} color={theme.foreground} numberOfLines={0} layout={{ flex: 1 }}>
            {m(msg("Start a conversation now"))}
          </Text>
          <Switch
            accessibilityTitle={m(msg("Start a conversation now"))}
            value={startNow}
            disabled={busy}
            onChange={setStartNow}
          />
        </View>
        {error ? (
          <Text key="error" fontSize={14} color={theme.danger} numberOfLines={0}>
            {error}
          </Text>
        ) : null}
        <Button
          key="file"
          fullWidth
          tone="contrast"
          label={busy ? m(msg("Filing…")) : m(msg({ context: "files a new ticket" })`File`)}
          disabled={trimmed === "" || busy}
          onPress={() => void submit()}
        />
      </ScrollPage>
    </View>
  );
}
