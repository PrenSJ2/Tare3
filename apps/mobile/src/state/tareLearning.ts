import { createTareLearningEnvironmentAtoms } from "@t3tools/client-runtime/state/tare-learning";

import { connectionAtomRuntime } from "../connection/runtime";
import { tareLibraryEnvironment } from "./tareLibrary";

export const tareLearningEnvironment = createTareLearningEnvironmentAtoms(connectionAtomRuntime, {
  skillsAtom: tareLibraryEnvironment.skills,
});
