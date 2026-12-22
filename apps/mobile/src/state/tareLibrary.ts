import { createTareCapabilitiesEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-capabilities";
import { createTareLibraryEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-library";

import { connectionAtomRuntime } from "../connection/runtime";

export const tareLibraryEnvironment = createTareLibraryEnvironmentAtoms(connectionAtomRuntime);

export const tareCapabilitiesEnvironment = createTareCapabilitiesEnvironmentAtoms(
  connectionAtomRuntime,
  tareLibraryEnvironment,
);
