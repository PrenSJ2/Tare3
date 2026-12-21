import { createFileRoute } from "@tanstack/react-router";

import { MemoryPage } from "../components/library/MemoryPage";
import { librarySearchFromUrl } from "../components/library/librarySearch";

export const Route = createFileRoute("/_chat/library/memory")({
  validateSearch: librarySearchFromUrl,
  component: MemoryPage,
});
