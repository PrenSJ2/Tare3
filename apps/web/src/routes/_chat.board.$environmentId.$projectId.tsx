import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute } from "@tanstack/react-router";

import { ProjectBoardPage } from "../components/tickets/ProjectBoardPage";

function ProjectBoardRoute() {
  const { environmentId, projectId } = Route.useParams();
  return (
    <ProjectBoardPage
      key={`${environmentId}:${projectId}`}
      environmentId={environmentId as EnvironmentId}
      projectId={projectId as ProjectId}
    />
  );
}

export const Route = createFileRoute("/_chat/board/$environmentId/$projectId")({
  component: ProjectBoardRoute,
});
