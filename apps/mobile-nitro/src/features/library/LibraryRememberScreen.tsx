import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { tareRememberInput } from "@t3tools/client-runtime/state/tare-memory";
import { msg } from "gt-i18n";
import { useRef, useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { tareMemoryEnvironment } from "../../state/tareLibrary.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { dismissKeyboard } from "../../ui/uikit.ts";
import { DetailSection, DetailText, Field } from "./LibraryUI.tsx";

/** apps/mobile's LibraryRememberRouteScreen: save a preference in the developer's own words. */
export function LibraryRememberScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { environmentId } = useRoute().params as DetailRoutes["LibraryRemember"];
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
          ? m(msg("Say what to remember."))
          : m(msg("Add at least one word that says when it applies.")),
      );
      return;
    }
    sending.current = true;
    dismissKeyboard();
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      tareMemoryEnvironment.remember,
      { environmentId, input: form.input },
      { reportFailure: false },
    );
    sending.current = false;
    setBusy(false);
    if (result._tag === "Success") {
      navigation.replace("LibraryMemory", { environmentId, item: `entry:${result.value.name}` });
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(
      (failure instanceof Error ? errorDisplayMessage(failure, m) : null) ??
        m(msg("An error occurred.")),
    );
  };
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{
          text: m(msg({ context: "page title, save a preference to tare's memory" })`Remember`),
        }}
      />
      <ScrollPage lazy paddingTop={12} paddingBottom={24} paddingHorizontal={20}>
        <View layout={{ gap: 20 }}>
          <DetailText
            tone="muted"
            text={m(
              msg(
                "A choice you want every later conversation to follow. It is put in front of a prompt that mentions one of its words.",
              ),
            )}
          />
          <DetailSection title={m(msg("What to remember"))}>
            <Field
              focus
              initial=""
              placeholder={m(msg("Use uv for Python, never pip."))}
              minHeight={96}
              onChange={(next) => {
                setText(next);
                setError(null);
              }}
            />
          </DetailSection>
          <DetailSection title={m(msg("When a prompt mentions"))}>
            <Field
              initial=""
              placeholder={m(msg("python, pip, virtualenv"))}
              minHeight={36}
              onChange={(next) => {
                setTerms(next);
                setError(null);
              }}
            />
          </DetailSection>
          <DetailSection title={m(msg("Only in project (optional)"))}>
            <Field
              initial=""
              placeholder={m(msg({ context: "applies in every project" })`Everywhere`)}
              minHeight={36}
              onChange={setProject}
            />
          </DetailSection>
          {error === null ? null : (
            <Text fontSize={14} color={theme.danger} numberOfLines={0}>
              {error}
            </Text>
          )}
          <Button
            fullWidth
            tone="primary"
            label={m(msg({ context: "button, save a preference to tare's memory" })`Remember`)}
            disabled={busy}
            onPress={() => void save()}
          />
        </View>
      </ScrollPage>
    </View>
  );
}
