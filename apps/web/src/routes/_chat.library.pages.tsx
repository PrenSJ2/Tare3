import { createFileRoute } from "@tanstack/react-router";

import { PagesPage } from "../components/library/PagesPage";
import { librarySearchFromUrl } from "../components/library/librarySearch";

export const Route = createFileRoute("/_chat/library/pages")({
  validateSearch: librarySearchFromUrl,
  component: PagesPage,
});
