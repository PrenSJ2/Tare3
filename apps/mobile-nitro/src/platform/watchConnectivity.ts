import { createWatchLinkStore } from "@t3tools/client-runtime/state/watch-needs-you";

import { t3Platform } from "./native.ts";

/** Whether a paired Apple Watch has the Tare3 app. Android's module reports none. */
export const watchLinkStore = createWatchLinkStore({
  read: () => t3Platform().getWatchLink(),
  listen: (onChange) => {
    t3Platform().setWatchLinkListener(onChange);
    return () => t3Platform().setWatchLinkListener(undefined);
  },
});

/** Replaces what the watch shows. False when there is no watch with the app to send it to. */
export function pushWatchSnapshot(snapshot: string, count: number): boolean {
  try {
    return t3Platform().pushWatchSnapshot(snapshot, count);
  } catch {
    // The session can drop between the state check and the send; the next change resends.
    return false;
  }
}

/** Each raw reply from the watch, including any that arrived before this listened. */
export function onWatchReply(listener: (reply: string) => void): () => void {
  t3Platform().setWatchReplyListener(listener);
  return () => t3Platform().setWatchReplyListener(undefined);
}
