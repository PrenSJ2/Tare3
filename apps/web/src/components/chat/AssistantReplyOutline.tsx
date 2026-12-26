import {
  replyOutlineView,
  setReplyShownWhole,
  toggleReplySection,
  type ReplySection,
} from "@t3tools/client-runtime/reply-outline";
import { T, useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { use, useState, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { findRevealRef, MarkdownFindContext } from "./markdownFindContext";

const pressOnKey = (toggle: () => void) => (event: KeyboardEvent) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  toggle();
};

function OutlineSection({
  section,
  summary,
  open,
  onToggle,
  render,
}: {
  section: ReplySection;
  summary: string;
  open: boolean;
  onToggle: () => void;
  render: (text: string, inline: boolean) => ReactNode;
}) {
  const gt = useGT();
  const searching = use(MarkdownFindContext);
  const revealRef = findRevealRef(onToggle);
  const chevron = (
    <ChevronRightIcon
      className={cn(
        "mt-[0.2rem] size-4 shrink-0 text-muted-foreground transition-transform rtl:rotate-180",
        open && "rotate-90 rtl:rotate-90",
      )}
      aria-hidden
    />
  );

  if (open) {
    return (
      <div className="flex items-start gap-1.5 py-1" data-reply-section="open">
        <button
          type="button"
          aria-expanded
          aria-label={gt`Collapse section`}
          className="-ms-1 cursor-pointer rounded-sm px-0.5 hover:bg-accent"
          data-scroll-anchor-ignore
          onClick={onToggle}
        >
          {chevron}
        </button>
        <div className="min-w-0 flex-1">{render(section.markdown, false)}</div>
      </div>
    );
  }

  return (
    <div data-reply-section="closed">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={false}
        className="-mx-1 flex cursor-pointer items-start gap-1.5 rounded-md px-1 py-1 hover:bg-accent/60"
        data-scroll-anchor-ignore
        // The whole text is mounted below while find is open, so this copy would count twice.
        data-thread-find-ignore={searching ? "" : undefined}
        onClick={onToggle}
        onKeyDown={pressOnKey(onToggle)}
      >
        {chevron}
        <div className="pointer-events-none min-w-0 flex-1 text-sm leading-relaxed">
          {render(summary, true)}
        </div>
      </div>
      {searching ? (
        <div hidden ref={revealRef}>
          {render(section.markdown, false)}
        </div>
      ) : null}
    </div>
  );
}

/** A long reply folded to one line per section; the reader opens what they want to read. */
export function AssistantReplyOutline({
  messageId,
  sections,
  whole,
  render,
}: {
  messageId: string;
  sections: ReadonlyArray<ReplySection>;
  /** The reply as it renders unfolded. */
  whole: ReactNode;
  render: (text: string, inline: boolean) => ReactNode;
}) {
  const [view, setView] = useState(() => replyOutlineView(messageId));

  return (
    <>
      {view.full ? (
        whole
      ) : (
        <div className="flex flex-col gap-0.5" data-reply-outline="">
          {sections.map((section, index) =>
            section.summary === null ? (
              // oxlint-disable-next-line react/no-array-index-key -- A finished reply's sections never reorder.
              <div key={index} className="ms-[1.375rem] py-1">
                {render(section.markdown, false)}
              </div>
            ) : (
              <OutlineSection
                // oxlint-disable-next-line react/no-array-index-key -- A finished reply's sections never reorder.
                key={index}
                section={section}
                summary={section.summary}
                open={view.open.has(index)}
                onToggle={() => setView(toggleReplySection(messageId, view, index))}
                render={render}
              />
            ),
          )}
        </div>
      )}
      <Button
        type="button"
        size="xs"
        variant="ghost-muted"
        className="mt-1 -ml-1"
        data-scroll-anchor-ignore
        onClick={() => setView(setReplyShownWhole(messageId, view, !view.full))}
      >
        {view.full ? <T>Show outline</T> : <T>Show full reply</T>}
      </Button>
    </>
  );
}
