import { createReviewPrompt } from "@t3tools/client-runtime/app-store";
import { TARE3_HAS_STORE_LISTING } from "@t3tools/shared/tare3Project";

import { t3Platform } from "../../platform/native.ts";
import {
  preferencesLoadedAtom,
  readPreferences,
  savePreferences,
} from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";

export const reviewPrompt = createReviewPrompt({
  load: () =>
    TARE3_HAS_STORE_LISTING && appAtomRegistry.get(preferencesLoadedAtom)
      ? readPreferences().reviewPrompt
      : undefined,
  save: (history) => void savePreferences({ reviewPrompt: history }),
  requestReview: () => t3Platform().requestReview(),
});
