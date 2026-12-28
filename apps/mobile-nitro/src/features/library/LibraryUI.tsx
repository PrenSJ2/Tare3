import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { useRef, useState, type ReactNode } from "react";
import { Text, TextInput, type TextInputRef, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { formatQueryError } from "../../state/forge.ts";
import { Button } from "../../ui/Button.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { dismissKeyboard, showAlert } from "../../ui/uikit.ts";

/** apps/mobile's useEnvironmentQuery, for the Library's reads. */
export function useLibraryQuery<A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const m = useMessages();
  return {
    data: AsyncResult.getOrElse(result, () => null),
    error: result._tag === "Failure" ? formatQueryError(result.cause, m) : null,
    isPending: result.waiting,
    refresh,
  };
}

/** Wrapping single-choice chips, for filters whose option count varies. */
export function FilterChips<Value extends string>(props: {
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly selected: Value;
  readonly onSelect: (value: Value) => void;
}) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {props.options.map((option) => {
        const on = option.value === props.selected;
        return (
          <Pressable
            key={option.value}
            onPress={() => props.onSelect(option.value)}
            layout={{ paddingLeft: 12, paddingRight: 12, paddingTop: 6, paddingBottom: 6 }}
            style={{ background: on ? theme.foreground : theme.groupedCard, cornerRadius: 15 }}
          >
            <Text fontSize={14} fontWeight="semibold" color={on ? theme.screen : theme.foreground}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A refused or failed decision says why; the server's reasons (a conflict, already decided) matter. */
export function useDecisionOutcome() {
  const m = useMessages();
  return (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      void showAlert(
        title,
        (error instanceof Error ? errorDisplayMessage(error, m) : null) ??
          m(msg("An error occurred.")),
      );
    }
    return false;
  };
}

export function LibraryRow(props: {
  readonly title: string;
  readonly line: string;
  readonly tone?: "warning";
  /** A state that asks for a look, said under the line in the warning colour. */
  readonly badge?: string;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <View>
      <Pressable
        onPress={props.onPress}
        layout={{ gap: 4, paddingLeft: 20, paddingRight: 20, paddingTop: 12, paddingBottom: 12 }}
      >
        <Text fontSize={16} color={theme.foreground} numberOfLines={3}>
          {props.title}
        </Text>
        {props.line === "" ? null : (
          <Text
            fontSize={12}
            color={props.tone === "warning" ? theme.warningForeground : theme.muted}
            numberOfLines={2}
          >
            {props.line}
          </Text>
        )}
        {props.badge === undefined ? null : (
          <Text fontSize={12} color={theme.warningForeground}>
            {props.badge}
          </Text>
        )}
      </Pressable>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}

/** A group's heading; `asking` draws the count of a group that wants a decision in the warning colour. */
export function LibraryGroupHeader(props: {
  readonly title: string;
  readonly count: number;
  readonly asking: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 20,
        paddingRight: 20,
        paddingTop: 20,
        paddingBottom: 4,
      }}
    >
      <Text fontSize={12} fontWeight="medium" color={theme.muted}>
        {props.title.toLocaleUpperCase()}
      </Text>
      <Text fontSize={12} color={props.asking ? theme.warningForeground : theme.muted}>
        {String(props.count)}
      </Text>
    </View>
  );
}

export function DetailSection(props: { readonly title: string; readonly children: ReactNode }) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 4 }}>
      <Text fontSize={12} fontWeight="medium" color={theme.muted}>
        {props.title}
      </Text>
      {props.children}
    </View>
  );
}

export function DetailText(props: { readonly text: string; readonly tone?: "warning" | "muted" }) {
  const theme = useTheme();
  return (
    <Text
      fontSize={props.tone === "muted" ? 12 : 14}
      color={
        props.tone === "warning"
          ? theme.warningForeground
          : props.tone === "muted"
            ? theme.muted
            : theme.foreground
      }
      numberOfLines={0}
    >
      {props.text}
    </Text>
  );
}

export function DetailFacts(props: {
  readonly facts: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly tone?: "warning";
  }>;
}) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 8 }}>
      {props.facts.map((fact) => (
        <View key={fact.label} layout={{ flexDirection: "row", gap: 12 }}>
          <Text fontSize={14} color={theme.muted} numberOfLines={0} layout={{ width: 96 }}>
            {fact.label}
          </Text>
          <Text
            fontSize={14}
            color={fact.tone === "warning" ? theme.warningForeground : theme.foreground}
            numberOfLines={0}
            layout={{ flex: 1 }}
          >
            {fact.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The words tare kept as its evidence. */
export function Quote(props: { readonly text: string | null }) {
  const theme = useTheme();
  const m = useMessages();
  return props.text ? (
    <View layout={{ flexDirection: "row", gap: 12 }}>
      <View layout={{ width: 2 }} style={{ background: theme.border }} />
      <Text fontSize={16} color={theme.secondary} numberOfLines={0} layout={{ flex: 1 }}>
        {`“${props.text}”`}
      </Text>
    </View>
  ) : (
    <DetailText tone="muted" text={m(msg("tare kept no quote for this one."))} />
  );
}

export function ReadOnlyNote() {
  const m = useMessages();
  return (
    <DetailText
      tone="muted"
      text={m(msg("This connection can read tare's memory but not decide on it."))}
    />
  );
}

// Module-level, so the field is focused when it mounts and not again on each render.
function focusOnMount(input: TextInputRef | null) {
  input?.focus();
}

export function Field(props: {
  readonly initial: string;
  readonly placeholder: string;
  readonly minHeight: number;
  readonly focus?: boolean;
  readonly onChange: (text: string) => void;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{ paddingLeft: 12, paddingRight: 12, paddingTop: 4, paddingBottom: 4 }}
      style={{ background: theme.groupedCard, cornerRadius: 12 }}
    >
      <TextInput
        defaultValue={props.initial}
        multiline
        placeholder={props.placeholder}
        onTextChanged={(change) => props.onChange(change.text)}
        {...(props.focus === true ? { ref: focusOnMount } : {})}
        layout={{ minHeight: props.minHeight }}
      />
    </View>
  );
}

/** A reason or a revision typed before a decision is sent; empty text cannot be sent. */
export function DecisionForm(props: {
  readonly placeholder: string;
  readonly confirmLabel: string;
  readonly confirmTone?: "primary" | "danger";
  readonly initial?: string;
  readonly tall?: boolean;
  readonly notesLabel?: string;
  readonly onCancel: () => void;
  readonly onSubmit: (text: string, notes: string) => Promise<void>;
}) {
  const m = useMessages();
  const [text, setText] = useState(props.initial ?? "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the busy state renders.
  const sending = useRef(false);
  const submit = async () => {
    if (sending.current || text.trim() === "") return;
    sending.current = true;
    dismissKeyboard();
    setBusy(true);
    await props.onSubmit(text, notes);
    sending.current = false;
    setBusy(false);
  };
  return (
    <View layout={{ gap: 8 }}>
      <Field
        focus
        initial={props.initial ?? ""}
        placeholder={props.placeholder}
        minHeight={props.tall === true ? 112 : 64}
        onChange={setText}
      />
      {props.notesLabel === undefined ? null : (
        <Field initial="" placeholder={props.notesLabel} minHeight={64} onChange={setNotes} />
      )}
      <View layout={{ flexDirection: "row", gap: 8 }}>
        <View layout={{ flex: 1 }}>
          <Button
            fullWidth
            tone={props.confirmTone ?? "primary"}
            label={props.confirmLabel}
            disabled={busy || text.trim() === ""}
            onPress={() => void submit()}
          />
        </View>
        <View layout={{ flex: 1 }}>
          <Button fullWidth label={m(msg("Cancel"))} disabled={busy} onPress={props.onCancel} />
        </View>
      </View>
    </View>
  );
}
