/**
 * The one thing `high` may not run while it carries a session on (`supervisor.in_tab_denied`):
 * deleting the developer's home folder or the disk wholesale. Everything else is theirs to do,
 * production included. It reads the command's text: a screen, not a sandbox.
 */
import { pythonRegex, shellWords, strip } from "./python.ts";

const SEGMENT = pythonRegex("&&|\\|\\||[;|&\\n]|\\$\\(|`");
const WRAPPERS = ["command", "env", "sudo", "exec", "time", "nohup"];
const HOME_OR_ROOT = new Set([
  "$HOME",
  "$HOME/",
  "$HOME/*",
  "${HOME}",
  "/",
  "/*",
  "/Applications",
  "/Library",
  "/System",
  "/Users",
  "/Users/",
  "/bin",
  "/etc",
  "/home",
  "/home/",
  "/private",
  "/usr",
  "~",
  "~/",
  "~/*",
]);

const stripTrailingSlashes = (target: string) => target.replace(/\/+$/, "");

/**
 * The `rm -r <target>` in `command` that would wipe home or the disk, or null. `home` is the
 * developer's home folder, resolved. Any flag with an `r` in it counts as recursive, `--force`
 * included: the Python reads it that way and a needless refusal here costs nothing.
 */
export function inTabDenied(command: string, home: string): string | null {
  for (const segment of command.split(SEGMENT)) {
    let words = shellWords(strip(strip(segment).replace(/^[({ ]+/, "")));
    while (
      words[0] !== undefined &&
      ((words[0].includes("=") && !words[0].startsWith("-")) || WRAPPERS.includes(words[0]))
    ) {
      words = words.slice(1);
    }
    if (words[0] !== "rm") continue;
    const rest = words.slice(1);
    const flags = rest
      .filter((word) => word.startsWith("-"))
      .map((word) => word.replace(/^-+/, ""))
      .join("");
    if (!flags.toLowerCase().includes("r")) continue;
    for (const target of rest.filter((word) => !word.startsWith("-"))) {
      const plain = stripTrailingSlashes(target) || "/";
      if (
        HOME_OR_ROOT.has(target) ||
        HOME_OR_ROOT.has(plain) ||
        plain === home ||
        plain === `${home}/*`
      ) {
        return `rm -r ${target}`;
      }
    }
  }
  return null;
}

/** What the session is told when the guard refuses a command. */
export const inTabDeniedReason = (hit: string) =>
  `autonomy high is carrying this session on, and \`${hit}\` would delete the developer's home ` +
  "folder or the whole disk. Everything else is yours to do, production included: delete only " +
  "what you mean to.";
