import { createFileRoute } from "@tanstack/react-router";

import { librarySearchFromUrl } from "../components/library/librarySearch";
import { YouPage } from "../components/library/YouPage";

export const Route = createFileRoute("/_chat/library/you")({
  validateSearch: librarySearchFromUrl,
  component: YouPage,
});
