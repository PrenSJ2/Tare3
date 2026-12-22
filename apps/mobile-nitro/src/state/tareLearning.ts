import { createTareLearningEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-learning";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { tareLibraryEnvironment } from "./tareLibrary.ts";

export const tareLearningEnvironment = createTareLearningEnvironmentAtoms(connectionAtomRuntime, {
  skillsAtom: tareLibraryEnvironment.skills,
});
