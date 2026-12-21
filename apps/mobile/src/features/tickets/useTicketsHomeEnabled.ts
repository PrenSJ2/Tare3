import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import { mobilePreferencesAtom } from "../../state/preferences";

/** Tare3: the threads tab opens on projects and their tickets unless turned off in Labs. */
export function useTicketsHomeEnabled(): boolean {
  return useAtomValue(
    mobilePreferencesAtom,
    (preferences) =>
      !AsyncResult.isSuccess(preferences) || preferences.value.ticketsHomeEnabled !== false,
  );
}
