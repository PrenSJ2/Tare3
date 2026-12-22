import { describe, expect, it } from "vite-plus/test";

import * as Format from "./format.ts";
import * as Links from "./links.ts";

const file = (name: string, body: string, tools: string[] = [], projects: string[] = []) =>
  `---\nname: ${name}\ntype: finding\nscope: universal\ntools: [${tools.join(", ")}]\nprojects: [${projects.join(", ")}]\nconfidence: verified\nsuperseded_by: null\ntags: []\n---\n\n${body}\n`;

const finding = (
  name: string,
  body: string,
  tools: string[] = [],
  projects: string[] = [],
): Links.Linkable => ({ ...Format.parseFinding(name, file(name, body, tools, projects))!, name });

const TIMER = "systemd-timer-needs-persistent";
const TIMER_LOGS = "systemd-timer-logs-under-the-service";
const brain = [
  finding(
    TIMER,
    "A systemd timer skips the runs it missed while the machine slept unless Persistent=true is set on the timer unit.\n\n**Why it matters:** the nightly backup silently did not run for a week.\n\n**How to apply:** set Persistent=true and check `systemctl list-timers`.",
    ["systemd"],
    ["backup"],
  ),
  finding(
    TIMER_LOGS,
    "A systemd timer writes nothing itself: the logs of each run are under the service unit the timer starts, so journalctl -u needs the service name.\n\n**Why it matters:** the timer's own log was empty and looked like nothing had run.",
    ["systemd"],
    ["backup"],
  ),
  finding(
    "sign-with-the-team-certificate",
    "Sign iOS builds only with the team certificate; a personal certificate passes locally and fails at upload.\n\n**Why it matters:** an upload was refused an hour into a release.",
    ["xcode"],
    ["app"],
  ),
  finding(
    "stripe-finalised-invoice-is-immutable",
    "A finalised Stripe invoice cannot be edited: void it and issue a new one.\n\n**Why it matters:** the API returns an error only at the last step.",
    ["stripe"],
    ["billing"],
  ),
  finding(
    "stripe-invoice-lines-come-back-reversed",
    "Stripe returns invoice lines newest first, so the first line of the invoice is last in the list.\n\n**How to apply:** sort by created before rendering.",
    ["stripe"],
    ["billing"],
  ),
  finding(
    "restart-unless-stopped-is-not-start-on-boot",
    "Docker's restart: unless-stopped does not start a container at boot if it was stopped by hand before the reboot.",
    ["docker"],
    ["server"],
  ),
  finding(
    "caddy-reload-fails-silently",
    "caddy reload exits 0 when the admin endpoint is off, and the old config keeps serving.\n\n**How to apply:** check the served config, not the exit code.",
    ["caddy"],
    ["server"],
  ),
  finding(
    "a-stale-process-looks-like-success",
    "When a reload or restart fails, the old process usually keeps serving, so every check passes against the version being replaced.\n\n**How to apply:** verify against something only the new process produces.",
    [],
    ["server"],
  ),
  finding(
    "macos-caches-negative-dns-answers",
    "macOS caches a negative DNS answer; flush the cache after creating a record.",
    ["macos"],
  ),
  finding(
    "watch-install-needs-phone-unlocked",
    "Installing a watch app from the Mac needs the paired phone unlocked and nearby.",
    ["xcode"],
    ["app"],
  ),
];
const pairs = (found: ReadonlyArray<Links.Suggestion>) =>
  found.map((s) => [s.from, s.to].toSorted().join(" + "));
const but = (name: string, patch: Partial<Links.Linkable>) =>
  brain.map((f) => (f.name === name ? { ...f, ...patch } : f));

describe("Links.suggest", () => {
  it("pairs findings about the same thing, most alike first, and leaves the rest alone", () => {
    const found = Links.suggest(brain, new Set());
    expect(pairs(found)).toEqual([
      "stripe-finalised-invoice-is-immutable + stripe-invoice-lines-come-back-reversed",
      "a-stale-process-looks-like-success + caddy-reload-fails-silently",
      `${TIMER_LOGS} + ${TIMER}`,
    ]);
    expect(found[2]!.id).toMatch(/^[0-9a-f]{40}$/);
    expect(found[2]!.id).toBe(Links.suggestionId(TIMER_LOGS, TIMER));
  });

  it("never suggests a pair that is linked, decided, archived or replaced", () => {
    const timers = `${TIMER_LOGS} + ${TIMER}`;
    expect(pairs(Links.suggest(but(TIMER, { links: [TIMER_LOGS] }), new Set()))).not.toContain(
      timers,
    );
    expect(
      pairs(Links.suggest(brain, new Set([Links.refusedKey(TIMER_LOGS, TIMER)]))),
    ).not.toContain(timers);
    expect(pairs(Links.suggest(but(TIMER, { status: "archived" }), new Set()))).not.toContain(
      timers,
    );
    expect(pairs(Links.suggest(but(TIMER, { supersededBy: "x" }), new Set()))).not.toContain(
      timers,
    );
  });

  it("leaves a repeat to the lint", () => {
    const again = { ...brain[0]!, name: "said-twice" };
    expect(pairs(Links.suggest([...brain, again], new Set()))).not.toContain(
      `said-twice + ${TIMER}`,
    );
  });
});

describe("Links.backlinks", () => {
  it("names each finding that links to another, and ignores links to nothing", () => {
    const [a, b, c] = brain as [Links.Linkable, Links.Linkable, Links.Linkable];
    const into = Links.backlinks([{ ...a, links: [b.name, "gone"] }, b, { ...c, links: [b.name] }]);
    expect(Object.fromEntries(into)).toEqual({ [b.name]: [a.name, c.name] });
  });
});

describe("Links.withLink and withoutLink", () => {
  const text = file("a", "The claim.\n\n**Why it matters:** it does.");

  it("adds a closing See also paragraph the parser reads back as a link", () => {
    const linked = Links.withLink(text, "b");
    expect(linked).toBe(text.replace(/\n$/, "\n\nSee also [[b]]\n"));
    expect(Format.parseFinding("a", linked)!.links).toEqual(["b"]);
    expect(Links.withLink(linked, "b")).toBe(linked);
    const twice = Links.withLink(linked, "c");
    expect(twice.endsWith("See also [[b]],\n[[c]]\n")).toBe(true);
    expect(twice.startsWith(text.slice(0, text.indexOf("The claim.")))).toBe(true);
  });

  it("takes a link back out, and leaves one written into a sentence", () => {
    const twice = Links.withLink(Links.withLink(text, "b"), "c");
    expect(Links.withoutLink(twice, "b").endsWith("See also [[c]]\n")).toBe(true);
    expect(Links.withoutLink(Links.withoutLink(twice, "b"), "c")).toBe(text);
    const inline = file("a", "It builds on [[b]] in a sentence.");
    expect(Links.withoutLink(inline, "b")).toBe(inline);
  });
});
