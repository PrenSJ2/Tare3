import * as LocalIssueTracker from "./LocalIssueTracker.ts";

/**
 * Tickets kept as files in the project itself, for a project with no issue tracker of its own.
 * Needs the platform FileSystem and Path, which the server provides.
 */
export const make = LocalIssueTracker.make;
