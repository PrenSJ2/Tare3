import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { ticketSourceName } from "@t3tools/client-runtime/state/tickets";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { appAtomRegistry } from "../../state/atom-registry";
import { issueEnvironment, refreshIssueLists } from "../../state/issues";
import { useAtomCommand } from "../../state/use-atom-command";
import { issueCommandError } from "../issues/issuePresentation";
import { PullRequestSheetContent } from "../pull-requests/PullRequestSheetContent";
import { startTicketConversation } from "./ticketActions";

/** Where a new ticket is filed: the project's tracker scope. Plain strings, as route params. */
export type NewTicketParams = {
  readonly environmentId: string;
  readonly projectId: string;
  readonly projectTitle: string;
  readonly tracker: string;
  readonly host?: string;
  readonly scope: string;
};

/** Files a ticket in a project's tracker: a title and, if there is one yet, a brief. */
export function NewTicketSheet({ route }: StaticScreenProps<NewTicketParams>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const params = route.params;
  const environmentId = EnvironmentId.make(params.environmentId);
  const scope = {
    projectId: ProjectId.make(params.projectId),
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
  const create = useAtomCommand(issueEnvironment.create, { reportFailure: false });
  const trimmed = title.trim();
  const source = ticketSourceName(params.tracker);
  const destination =
    source === null
      ? gt`Kept in ${{ project: params.projectTitle }}`
      : gt`Goes to ${{ source }} · ${{ scope: params.scope }}`;

  const submit = async () => {
    if (trimmed === "" || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const result = await create({
      environmentId,
      input: { ...scope, title: trimmed, body: brief, labels: [], assignees: [] },
    });
    const failure = issueCommandError(result, m);
    if (failure !== null || result._tag !== "Success") {
      inFlight.current = false;
      setBusy(false);
      setError(failure ?? gt`The tracker refused it.`);
      return;
    }
    refreshIssueLists(environmentId);
    navigation.goBack();
    if (!startNow) return;
    const detail = await executeAtomQuery(
      appAtomRegistry,
      issueEnvironment.detail({ environmentId, input: { ...scope, key: result.value.key } }),
      { reportFailure: false },
    );
    if (detail._tag !== "Success") return;
    await startTicketConversation({
      navigation,
      messages: m,
      environmentId,
      projectTitle: params.projectTitle,
      ticket: detail.value,
    });
  };

  return (
    <PullRequestSheetContent
      busy={busy}
      title={gt`New ticket`}
      subtitle={destination}
      footer={
        <Button
          fullWidth
          tone="contrast"
          label={busy ? gt`Filing…` : gt({ context: "files a new ticket" })`File`}
          loading={busy}
          disabled={trimmed === ""}
          onPress={() => void submit()}
        />
      }
    >
      <TextInput
        editable={!busy}
        autoFocus
        accessibilityLabel={gt`Ticket title`}
        placeholder={gt({ context: "a ticket's title" })`Title`}
        placeholderTextColorClassName="accent-foreground-muted"
        maxLength={1024}
        value={title}
        onChangeText={setTitle}
        returnKeyType="next"
        className="min-h-12 rounded-[20px] bg-grouped-card px-4 text-base text-foreground"
      />
      <TextInput
        multiline
        editable={!busy}
        accessibilityLabel={gt`Brief for the agent`}
        placeholder={gt`Brief for the agent: what done looks like`}
        placeholderTextColorClassName="accent-foreground-muted"
        maxLength={65536}
        value={brief}
        onChangeText={setBrief}
        className="min-h-36 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        style={{ textAlignVertical: "top" }}
      />
      <View className="flex-row items-center gap-3 px-1">
        <Text className="min-w-0 flex-1 text-sm text-foreground">
          {gt`Start a conversation now`}
        </Text>
        <ThemedSwitch
          accessibilityLabel={gt`Start a conversation now`}
          value={startNow}
          onValueChange={setStartNow}
          disabled={busy}
        />
      </View>
      {error ? (
        <Text selectable className="text-sm text-danger-foreground">
          {error}
        </Text>
      ) : null}
    </PullRequestSheetContent>
  );
}
