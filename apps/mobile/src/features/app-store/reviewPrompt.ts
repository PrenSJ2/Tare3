import { createReviewPrompt } from "@t3tools/client-runtime/app-store";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { TARE3_HAS_STORE_LISTING } from "@t3tools/shared/tare3Project";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as StoreReview from "expo-store-review";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";

export const reviewPrompt = createReviewPrompt({
  load: () => {
    if (!TARE3_HAS_STORE_LISTING) return undefined;
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    return AsyncResult.isSuccess(preferences)
      ? (preferences.value.reviewPrompt ?? null)
      : undefined;
  },
  save: (history) => {
    void runAtomCommand(appAtomRegistry, saveMobilePreferences, { reviewPrompt: history });
  },
  requestReview: async () => {
    if (await StoreReview.isAvailableAsync()) await StoreReview.requestReview();
  },
});
