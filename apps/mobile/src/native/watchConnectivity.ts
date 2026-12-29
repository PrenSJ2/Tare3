import {
  createWatchLinkStore,
  type WatchLinkState,
} from "@t3tools/client-runtime/state/watch-needs-you";
import { requireOptionalNativeModule } from "expo";

interface NativeEvents {
  readonly onReply: { readonly reply: string };
  readonly onStateChange: WatchLinkState;
}

interface WatchConnectivityModule {
  getState(): WatchLinkState;
  pushSnapshot(snapshot: string, count: number): boolean;
  takeReplies(): ReadonlyArray<string>;
  stopReplies(): void;
  addListener<K extends keyof NativeEvents>(
    event: K,
    listener: (event: NativeEvents[K]) => void,
  ): { remove(): void };
}

// iOS only; Android and iPad without a watch report no watch.
const native = requireOptionalNativeModule<WatchConnectivityModule>("T3WatchConnectivity");

/** Whether a paired Apple Watch has the Tare3 app, from modules/t3-watch-connectivity. */
export const watchLinkStore = createWatchLinkStore(
  native === null
    ? null
    : {
        read: () => native.getState(),
        listen: (onChange) => {
          const subscription = native.addListener("onStateChange", onChange);
          return () => subscription.remove();
        },
      },
);

/** Replaces what the watch shows. False when there is no watch with the app to send it to. */
export function pushWatchSnapshot(snapshot: string, count: number): boolean {
  if (native === null) return false;
  try {
    return native.pushSnapshot(snapshot, count);
  } catch {
    // The session can drop between the state check and the send; the next change resends.
    return false;
  }
}

/** Each raw reply from the watch, including any that arrived before this listened. */
export function onWatchReply(listener: (reply: string) => void): () => void {
  if (native === null) return () => {};
  const subscription = native.addListener("onReply", (event) => listener(event.reply));
  for (const reply of native.takeReplies()) listener(reply);
  return () => {
    native.stopReplies();
    subscription.remove();
  };
}
