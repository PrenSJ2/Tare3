import {
  type ReplySection,
  replyOutlineView,
  setReplyShownWhole,
  toggleReplySection,
} from "@t3tools/client-runtime/reply-outline";
import { msg } from "gt-i18n";
import { type ComponentProps, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { resolveMarkdownFontSizes } from "../../state/preferences.logic.ts";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { MessageMarkdown } from "./MessageMarkdown.tsx";

/** The reply's own left padding, which the outline reaches into so its chevrons are easier to hit. */
const REPLY_INSET = 16;
const CHEVRON_COLUMN = 20;
const GUTTER = REPLY_INSET + CHEVRON_COLUMN;

const OUTLINE_LAYOUT = { marginLeft: -REPLY_INSET, gap: 8 } as const;
const ROW_LAYOUT = { flexDirection: "row", alignItems: "stretch" } as const;
const GUTTER_LAYOUT = { width: GUTTER, paddingLeft: REPLY_INSET } as const;
const TEXT_LAYOUT = { flex: 1, minWidth: 0 } as const;
const UNFOLDED_LAYOUT = { paddingLeft: GUTTER } as const;
const FILL_LAYOUT = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;
const SWITCH_LAYOUT = { minHeight: 40, justifyContent: "center", alignSelf: "flex-start" } as const;
const SWITCH_FOLDED_LAYOUT = { ...SWITCH_LAYOUT, marginLeft: GUTTER } as const;

type ReplyMarkdownProps = Omit<ComponentProps<typeof MessageMarkdown>, "text">;

/** What a screen reader calls a section: its summary without the markdown marks. */
function sectionTitle(summary: string): string {
  return summary.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "");
}

/**
 * A long finished reply folded to one line per section. A folded line opens its section; an open
 * section closes from its chevron column only, so its text, links and code stay selectable.
 */
export function ReplyOutline(props: {
  readonly messageId: string;
  readonly text: string;
  readonly sections: ReadonlyArray<ReplySection>;
  /** What the reply's markdown gets when drawn whole; each open section gets the same. */
  readonly markdown: ReplyMarkdownProps;
}) {
  const theme = useTheme();
  const m = useMessages();
  const typography = useAppearanceTypography();
  const [view, setView] = useState(() => replyOutlineView(props.messageId));
  const { markdown } = props;

  if (view.full) {
    return (
      <>
        <MessageMarkdown {...markdown} text={props.text} />
        <Pressable
          onPress={() => setView(setReplyShownWhole(props.messageId, view, false))}
          layout={SWITCH_LAYOUT}
        >
          <Text fontSize={14} color={theme.muted} iosRenderer="label">
            {m(msg("Show outline"))}
          </Text>
        </Pressable>
      </>
    );
  }

  // The chevron centers on the first line of body text, whatever base size the reader chose.
  const markLayout = {
    height: resolveMarkdownFontSizes(typography.appearance.baseFontSize).bodyLineHeight,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  return (
    <View layout={OUTLINE_LAYOUT}>
      {props.sections.map((section, index) => {
        const { summary } = section;
        if (summary === null) {
          return (
            // oxlint-disable-next-line react/no-array-index-key -- sections of one finished reply never reorder
            <View key={index} layout={UNFOLDED_LAYOUT}>
              <MessageMarkdown {...markdown} text={section.markdown} />
            </View>
          );
        }
        const open = view.open.has(index);
        const toggle = () => setView(toggleReplySection(props.messageId, view, index));
        const title = sectionTitle(summary);
        const chevron = (
          <View layout={markLayout}>
            <Icon
              name={open ? "chevron.down" : "chevron.right"}
              size={11}
              color={theme.iconSubtle}
            />
          </View>
        );
        return open ? (
          // oxlint-disable-next-line react/no-array-index-key -- sections of one finished reply never reorder
          <View key={index} layout={ROW_LAYOUT}>
            <Pressable
              onPress={toggle}
              accessibilityTitle={m(msg`Close ${{ title }}`)}
              layout={GUTTER_LAYOUT}
            >
              {chevron}
            </Pressable>
            <View layout={TEXT_LAYOUT}>
              <MessageMarkdown {...markdown} text={section.markdown} />
            </View>
          </View>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- sections of one finished reply never reorder
          <View key={index} layout={ROW_LAYOUT}>
            <View layout={GUTTER_LAYOUT}>{chevron}</View>
            <View layout={TEXT_LAYOUT}>
              <MessageMarkdown
                threadRef={markdown.threadRef}
                workspaceRoot={markdown.workspaceRoot}
                reply={markdown.reply}
                text={summary}
              />
            </View>
            {/* Over the summary, so a touch on its text opens the section instead of selecting. */}
            <Pressable
              onPress={toggle}
              accessibilityTitle={m(msg`Open ${{ title }}`)}
              layout={FILL_LAYOUT}
            />
          </View>
        );
      })}
      <Pressable
        onPress={() => setView(setReplyShownWhole(props.messageId, view, true))}
        layout={SWITCH_FOLDED_LAYOUT}
      >
        <Text fontSize={14} color={theme.muted} iosRenderer="label">
          {m(msg("Show full reply"))}
        </Text>
      </Pressable>
    </View>
  );
}
