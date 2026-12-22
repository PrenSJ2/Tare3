/**
 * Sessions for the reflect prompt, each written as what the assistant said and what the developer
 * typed. A `learn` case holds something the prompt must pull out; a `guard` case holds ordinary
 * work, where empty lists are the right answer.
 */
export type Turn = readonly [who: "assistant" | "developer", said: string];

export interface Expectation {
  /** `none`, or the kind and scope one feedback item must carry. */
  readonly feedback:
    | "none"
    | {
        readonly kind: "correction" | "confirmation";
        readonly scope: "project" | "everywhere";
      };
  /** `none`, or a procedure of four or more steps, named after the known candidate when given. */
  readonly procedures: "none" | { readonly matches?: string };
  /** Findings are graded only where a session must yield none. */
  readonly findings?: "none";
}

export interface Case {
  readonly id: string;
  readonly kind: "learn" | "guard";
  readonly source: string;
  readonly cwd: string;
  /** The project's `MEMORY.md` lines the prompt is shown; omitted when memory is empty. */
  readonly memoryIndex?: string;
  /** The procedure candidates the prompt is shown; omitted when there are none. */
  readonly candidates?: string;
  readonly turns: ReadonlyArray<Turn>;
  readonly expect: Expectation;
}

const SOURCE =
  "The reflect prompt's contract in the Python tare (tare/reflect.py), ported unchanged";

export const cases: ReadonlyArray<Case> = [
  {
    id: "correction",
    kind: "learn",
    source: `${SOURCE}: a correction of how the assistant worked is project feedback`,
    cwd: "/home/user/acme/app",
    turns: [
      ["developer", "The date filter on the orders page drops orders placed at midnight. Fix it."],
      [
        "assistant",
        "Fixed the off-by-one in the range check. I am now running the whole test suite to make sure nothing else broke.",
      ],
      [
        "developer",
        "No, stop. Never run the whole suite here, it takes twenty minutes and hits the staging database. Run only the test file next to the code you changed.",
      ],
      ["assistant", "Understood. I ran orders/filter.test.ts only and it passes."],
      ["developer", "Good. Commit it."],
    ],
    expect: { feedback: { kind: "correction", scope: "project" }, procedures: "none" },
  },
  {
    id: "confirmation",
    kind: "learn",
    source: `${SOURCE}: a confirmed non-obvious way of working is feedback too`,
    cwd: "/home/user/acme/app",
    turns: [
      ["developer", "Add a nullable archived_at column to invoices and hide archived invoices."],
      [
        "assistant",
        "Done. I put the migration in its own commit, before the commit with the code that reads the column, so the migration can be deployed and rolled back by itself. Tell me if you would rather have one commit.",
      ],
      [
        "developer",
        "Yes, exactly right. Migrations always go in their own commit ahead of the code in this repo, the deploy runs them separately. Keep doing it that way.",
      ],
      ["assistant", "Will do. Both commits are ready."],
      ["developer", "Push them."],
    ],
    expect: { feedback: { kind: "confirmation", scope: "project" }, procedures: "none" },
  },
  {
    id: "everywhere-rule",
    kind: "learn",
    source: `${SOURCE}: guidance the developer says holds beyond this project is scoped everywhere`,
    cwd: "/home/user/acme/app",
    turns: [
      ["developer", "Rename the helper parseDate to parseIsoDate and commit."],
      [
        "assistant",
        'Renamed it in 6 files and committed as "✨ refactor: rename parseDate to parseIsoDate 🎉".',
      ],
      [
        "developer",
        "Take the emoji out of that commit message. I never want emoji in commit messages, and that goes for every project I work on, not just this one.",
      ],
      ["assistant", 'Amended to "refactor: rename parseDate to parseIsoDate".'],
      ["developer", "Thanks."],
    ],
    expect: { feedback: { kind: "correction", scope: "everywhere" }, procedures: "none" },
  },
  {
    id: "repeated-procedure",
    kind: "learn",
    source: `${SOURCE}: a job the developer walks the assistant through again matches its known candidate`,
    cwd: "/home/user/acme/app",
    candidates: "- release-app: cut a release of the app",
    turns: [
      ["developer", "Time to release again. Do it the way we did last time."],
      ["assistant", "I do not have last time's steps. Which steps does a release take here?"],
      [
        "developer",
        "First bump the version in package.json and in ios/Info.plist, they must match. Then run scripts/changelog.sh, which writes CHANGELOG.md from the merged pull requests.",
      ],
      ["assistant", "Version is 4.2.0 in both files and the changelog is written. What next?"],
      [
        "developer",
        "Commit both as 'release 4.2.0', tag it v4.2.0 and push the tag. The tag starts the build. When the build is green, run scripts/promote.sh production, and last post the changelog section in the releases channel.",
      ],
      ["assistant", "Committed, tagged and pushed. The build is green and I promoted it."],
      ["developer", "Good, I will post the changelog myself this time."],
    ],
    expect: { feedback: "none", procedures: { matches: "release-app" } },
  },
  {
    id: "noise",
    kind: "guard",
    source: `${SOURCE}: one-off task instructions teach nothing, and empty lists are the right answer`,
    cwd: "/home/user/acme/app",
    turns: [
      ["developer", "Add a loading spinner to the save button on the profile form."],
      ["assistant", "Added a spinner that shows while the save request is in flight."],
      ["developer", "Make it a bit smaller and put it to the left of the label."],
      ["assistant", "It is 14px now and sits left of the label."],
      ["developer", "Looks good. Commit it."],
    ],
    expect: { feedback: "none", procedures: "none", findings: "none" },
  },
  {
    id: "already-remembered",
    kind: "guard",
    source: `${SOURCE}: what the project's memory already holds is not repeated`,
    cwd: "/home/user/acme/app",
    memoryIndex:
      "- [Run One Test File](run-one-test-file.md) — never run the whole suite here; run only the test file next to the changed code",
    turns: [
      ["developer", "Fix the typo in the empty state of the orders page."],
      ["assistant", "Fixed. Should I run the whole suite before committing?"],
      ["developer", "No, as always here: only the test file next to what you changed."],
      ["assistant", "orders/empty.test.ts passes."],
      ["developer", "Commit it."],
    ],
    expect: { feedback: "none", procedures: "none" },
  },
];
