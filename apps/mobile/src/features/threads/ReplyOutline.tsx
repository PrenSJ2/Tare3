import {
  replyOutlineView,
  setReplyShownWhole,
  toggleReplySection,
  type ReplySection,
} from "@t3tools/client-runtime/reply-outline";
import * as Haptics from "expo-haptics";
import { T } from "gt-react-native";
import { Fragment, useContext, useState, type ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { MarkdownImageAvailableWidthContext } from "./ThreadMarkdownImage";
import { ThreadDisclosureChevron } from "./thread-work-log";

const GUTTER_WIDTH = 20;

const spokenSummary = (summary: string) =>
  summary.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "");

/**
 * A long reply folded to one line per section. Mount it keyed by the message, since what the
 * reader opened is read once from the session's memory.
 */
export function ReplyOutline(props: {
  readonly messageId: string;
  readonly sections: ReadonlyArray<ReplySection>;
  /** The reply's body line height, which centers the chevron on a row's first line. */
  readonly lineHeight: number;
  readonly iconColor: ColorValue;
  /** One section's markdown, or the whole reply for `null`. */
  readonly renderSection: (index: number | null) => ReactNode;
  readonly renderSummary: (summary: string) => ReactNode;
  /** Called before the reply changes height; `fromEnd` when it shrinks above the control pressed. */
  readonly onResize?: ((fromEnd: boolean) => void) | undefined;
}) {
  const [view, setView] = useState(() => replyOutlineView(props.messageId));
  const sectionWidth = useContext(MarkdownImageAvailableWidthContext) - GUTTER_WIDTH;

  const showWhole = (full: boolean) => {
    void Haptics.selectionAsync();
    props.onResize?.(!full);
    setView(setReplyShownWhole(props.messageId, view, full));
  };

  return (
    <>
      {view.full
        ? props.renderSection(null)
        : props.sections.map((section, index) => {
            if (section.summary === null) {
              // oxlint-disable-next-line react/no-array-index-key -- sections have no identity but their order
              return <Fragment key={index}>{props.renderSection(index)}</Fragment>;
            }
            const open = view.open.has(index);
            const toggle = () => {
              void Haptics.selectionAsync();
              props.onResize?.(false);
              setView(toggleReplySection(props.messageId, view, index));
            };
            const chevron = (
              <View
                className="items-center justify-center"
                style={{ width: GUTTER_WIDTH, height: props.lineHeight }}
              >
                <ThreadDisclosureChevron
                  expanded={open}
                  collapsedDirection="right"
                  size={11}
                  tintColor={props.iconColor}
                />
              </View>
            );
            const label = spokenSummary(section.summary);
            // The open section's own text stays out of the button, so it selects and links work.
            return open ? (
              // oxlint-disable-next-line react/no-array-index-key -- sections have no identity but their order
              <View key={index} className="flex-row">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ expanded: true }}
                  hitSlop={{ top: 6, bottom: 6, left: 12, right: 6 }}
                  className="active:opacity-70"
                  onPress={toggle}
                >
                  {chevron}
                </Pressable>
                <View className="min-w-0 flex-1">
                  <MarkdownImageAvailableWidthContext value={sectionWidth}>
                    {props.renderSection(index)}
                  </MarkdownImageAvailableWidthContext>
                </View>
              </View>
            ) : (
              <Pressable
                // oxlint-disable-next-line react/no-array-index-key -- sections have no identity but their order
                key={index}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ expanded: false }}
                className="flex-row active:opacity-70"
                onPress={toggle}
              >
                {chevron}
                <View pointerEvents="none" className="min-w-0 flex-1">
                  {props.renderSummary(section.summary)}
                </View>
              </Pressable>
            );
          })}
      <Pressable
        accessibilityRole="button"
        hitSlop={10}
        className="mt-1 self-start py-1.5 active:opacity-70"
        onPress={() => showWhole(!view.full)}
      >
        <Text className="font-t3-medium text-xs text-foreground-secondary">
          {view.full ? <T>Show outline</T> : <T>Show full reply</T>}
        </Text>
      </Pressable>
    </>
  );
}
