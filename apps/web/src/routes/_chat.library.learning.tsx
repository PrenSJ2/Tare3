import { createFileRoute } from "@tanstack/react-router";

import { LearningPage } from "../components/library/LearningPage";
import { librarySearchFromUrl } from "../components/library/librarySearch";

export const Route = createFileRoute("/_chat/library/learning")({
  validateSearch: librarySearchFromUrl,
  component: LearningPage,
});
