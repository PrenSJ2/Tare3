import { createTareMemoryEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-memory";

import { connectionAtomRuntime } from "../connection/runtime";
import { tareLibraryEnvironment } from "./tareLibrary";

export const tareMemoryEnvironment = createTareMemoryEnvironmentAtoms(
  connectionAtomRuntime,
  tareLibraryEnvironment,
);
