import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { tareMemoryProjects, tareMemoryRows } from "@t3tools/client-runtime/state/tare-library";
import { tareRememberInput } from "@t3tools/client-runtime/state/tare-memory";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { tareLibraryEnvironment } from "../../state/tareLibrary";
import { tareMemoryEnvironment } from "../../state/tareMemory";
import { useAtomCommand } from "../../state/use-atom-command";
import type { LibraryEnvironmentParams } from "./libraryPresentation";

const FIELD = "rounded-xl border border-input-border bg-input px-3 py-2 text-base text-foreground";

/** Save a preference in the developer's own words; it is put in front of prompts from now on. */
export function LibraryRememberRouteScreen({ route }: StaticScreenProps<LibraryEnvironmentParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const remember = useAtomCommand(tareMemoryEnvironment.remember, { reportFailure: false });
  // Project names memory already knows, offered for the "only in" field.
  const memory = useEnvironmentQuery(tareLibraryEnvironment.memory({ environmentId, input: {} }));
  const projects = memory.data === null ? [] : tareMemoryProjects(tareMemoryRows(memory.data));
  const [text, setText] = useState("");
  const [terms, setTerms] = useState("");
  const [project, setProject] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the busy state renders.
  const sending = useRef(false);
  const save = async () => {
    if (sending.current) return;
    const form = tareRememberInput({ text, terms, project });
    if (!form.ok) {
      setError(
        form.missing === "text"
          ? gt`Say what to remember.`
          : gt`Add at least one word that says when it applies.`,
      );
      return;
    }
    sending.current = true;
    setBusy(true);
    const result = await remember({ environmentId, input: form.input });
    sending.current = false;
    setBusy(false);
    if (result._tag === "Success") {
      navigation.dispatch(
        StackActions.replace("LibraryMemory", {
          environmentId,
          item: `entry:${result.value.name}`,
        }),
      );
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(
      (failure instanceof Error ? errorDisplayMessage(failure, m) : null) ?? gt`An error occurred.`,
    );
  };
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt({ context: "page title, save a preference to tare's memory" })`Remember`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-5 px-5 pt-3"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <Text className="text-sm text-foreground-muted">
          {gt`A choice you want every later conversation to follow. It is put in front of a prompt that mentions one of its words.`}
        </Text>
        <View className="gap-1">
          <Text className="font-t3-medium text-xs text-foreground-muted">{gt`What to remember`}</Text>
          <TextInput
            autoFocus
            multiline
            value={text}
            editable={!busy}
            accessibilityLabel={gt`What to remember`}
            placeholder={gt`Use uv for Python, never pip.`}
            onChangeText={(next) => {
              setText(next);
              setError(null);
            }}
            className={`min-h-24 ${FIELD}`}
            textAlignVertical="top"
          />
        </View>
        <View className="gap-1">
          <Text className="font-t3-medium text-xs text-foreground-muted">
            {gt`When a prompt mentions`}
          </Text>
          <TextInput
            value={terms}
            editable={!busy}
            autoCapitalize="none"
            accessibilityLabel={gt`When a prompt mentions`}
            placeholder={gt`python, pip, virtualenv`}
            onChangeText={(next) => {
              setTerms(next);
              setError(null);
            }}
            className={FIELD}
          />
        </View>
        <View className="gap-1">
          <Text className="font-t3-medium text-xs text-foreground-muted">
            {gt`Only in project (optional)`}
          </Text>
          <TextInput
            value={project}
            editable={!busy}
            autoCapitalize="none"
            accessibilityLabel={gt`Only in project (optional)`}
            placeholder={gt({ context: "applies in every project" })`Everywhere`}
            onChangeText={setProject}
            className={FIELD}
          />
          {projects.length === 0 ? null : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              className="-mx-5"
              contentContainerClassName="gap-2 px-5 pt-1"
            >
              {projects.map((name) => (
                <Chip
                  key={name}
                  size="small"
                  label={name}
                  selected={name === project.trim()}
                  disabled={busy}
                  onPress={() => setProject(name === project.trim() ? "" : name)}
                />
              ))}
            </ScrollView>
          )}
        </View>
        {error === null ? null : (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </Text>
        )}
        <Button
          fullWidth
          tone="primary"
          label={gt({ context: "button, save a preference to tare's memory" })`Remember`}
          loading={busy}
          onPress={() => void save()}
        />
      </ScreenScrollView>
    </View>
  );
}
