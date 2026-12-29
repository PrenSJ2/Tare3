import { createTareOutsideSessionsEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-outside-sessions";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const tareOutsideSessionsEnvironment =
  createTareOutsideSessionsEnvironmentAtoms(connectionAtomRuntime);
