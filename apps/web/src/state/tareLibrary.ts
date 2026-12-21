import { createTareLibraryEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-library";

import { connectionAtomRuntime } from "../connection/runtime";

export const tareLibraryEnvironment = createTareLibraryEnvironmentAtoms(connectionAtomRuntime);
