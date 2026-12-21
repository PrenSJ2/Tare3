import { createFileRoute } from "@tanstack/react-router";

import { SkillsPage } from "../components/library/SkillsPage";
import { librarySearchFromUrl } from "../components/library/librarySearch";

export const Route = createFileRoute("/_chat/library/skills")({
  validateSearch: librarySearchFromUrl,
  component: SkillsPage,
});
