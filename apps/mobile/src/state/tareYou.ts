import { createTareYouEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-you";

import { connectionAtomRuntime } from "../connection/runtime";
import { tareLibraryEnvironment } from "./tareLibrary";

export const tareYouEnvironment = createTareYouEnvironmentAtoms(connectionAtomRuntime, {
  memoryAtom: tareLibraryEnvironment.memory,
});
