import { createTareYouEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-you";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { tareLibraryEnvironment } from "./tareLibrary.ts";

export const tareYouEnvironment = createTareYouEnvironmentAtoms(connectionAtomRuntime, {
  memoryAtom: tareLibraryEnvironment.memory,
});
