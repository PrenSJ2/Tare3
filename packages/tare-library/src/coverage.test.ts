import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as Coverage from "./coverage.ts";
import * as Format from "./format.ts";
import * as TareLibrary from "./TareLibrary.ts";

const DAY_MS = 24 * 60 * 60_000;
// Noon, so the local day is the same day in every time zone the tests run in.
const NOW_MS = Date.UTC(2026, 11, 26, 12);
const day = (daysAgo: number) => Format.formatDay(Format.localDay(NOW_MS - daysAgo * DAY_MS));
const at = (daysAgo: number) => Format.utcIsoSeconds(NOW_MS - daysAgo * DAY_MS);
const logLine = (daysAgo: number, project: string, names: ReadonlyArray<string>) =>
  JSON.stringify({ at: at(daysAgo), session_id: "s", project, prompt: "p", names });

const everything = (names: ReadonlyArray<string>): Coverage.CoverageReads => ({
  ever: new Set(names),
  recent: new Set(names),
  projects: [],
});

describe("coverageRows", () => {
  it("folds a worktree's entries and proposals into its repository's row", () => {
    const rows = Coverage.coverageRows({
      entries: [
        { name: "a", scope: "project", projects: ["shop"], saved: day(40), modified: day(40) },
        { name: "b", scope: "project", projects: ["t3-1f2e"], saved: day(2), modified: day(2) },
        {
          name: "c",
          scope: "project",
          projects: ["Shop", "t3-1f2e"],
          saved: day(40),
          modified: day(40),
        },
      ],
      proposals: [
        { scope: "project", projects: ["src"] },
        { scope: "project", projects: ["scratch"] },
      ],
      reads: everything(["a"]),
      aliases: Coverage.projectAliases([
        { folder: "shop", project: "shop" },
        { folder: "t3-1f2e", project: "shop" },
        { folder: "src", project: "shop" },
      ]),
      nowMs: NOW_MS,
    });
    expect(rows).toEqual([
      {
        kind: "project",
        name: "shop",
        names: ["shop", "t3-1f2e", "Shop", "src"],
        held: 3,
        added7d: 1,
        read30d: 1,
        neverRead: 2,
        proposals: 1,
      },
      // No repository is known for it, so it keeps a row under its own name.
      {
        kind: "project",
        name: "scratch",
        names: ["scratch"],
        held: 0,
        added7d: 0,
        read30d: 0,
        neverRead: 0,
        proposals: 1,
      },
    ]);
  });

  it("leaves a folder name two repositories share under its own name", () => {
    const aliases = Coverage.projectAliases([
      { folder: "src", project: "shop" },
      { folder: "src", project: "blog" },
      { folder: "main", project: "shop" },
    ]);
    expect([...aliases]).toEqual([["main", "shop"]]);
  });

  it("names a folder above one known repository as that repository, and above several as none", () => {
    const code = "/home/dev/code";
    const above = Coverage.soleRepositoryAbove([
      {
        root: `${code}/regulatoryAi/regulatory-ai/src`,
        project: "src",
        above: [`${code}/regulatoryAi/regulatory-ai`, `${code}/regulatoryAi`, code],
      },
      { root: `${code}/dough.tax/dough`, project: "dough", above: [`${code}/dough.tax`, code] },
      // A repository inside another has no folders of its own above it.
      { root: `${code}/dough.tax/dough/vendor/kit`, project: "kit", above: [] },
    ]);
    expect([...above]).toEqual([
      [`${code}/regulatoryAi/regulatory-ai`, "src"],
      [`${code}/regulatoryAi`, "src"],
      [`${code}/dough.tax`, "dough"],
    ]);

    const folder = (path: string) => path.slice(path.lastIndexOf("/") + 1);
    const aliases = Coverage.projectAliases([
      ...[...above].map(([path, project]) => ({ folder: folder(path), project })),
      // The app's own worktree folders, and a project of its own named as a folder above is.
      { folder: "t3-0abe4b4b-31d4f41f8c6953fd", project: "src" },
      { folder: "dough.tax", project: "dough.tax" },
    ]);
    expect(
      Coverage.projectsFiledUnder(
        ["regulatoryAi", "regulatory-ai", "t3-0abe4b4b-31d4f41f8c6953fd", "dough.tax", "code"],
        aliases,
      ),
    ).toEqual(["src", "dough.tax", "code"]);
  });

  it("shows a filing name as the one app project's title, and not when two share it", () => {
    expect(
      Coverage.projectTitles([
        { project: "src", title: "Mutaris" },
        { project: "dough", title: "dough" },
        { project: "shop", title: "Shop web" },
        { project: "shop", title: "Shop api" },
      ]),
    ).toEqual({ src: "Mutaris" });
  });

  it("files a worktree's name under its repository, once, and leaves an unknown name alone", () => {
    const aliases = Coverage.projectAliases([{ folder: "t3-1f2e", project: "shop" }]);
    expect(Coverage.projectsFiledUnder(["T3-1f2e", "shop", "src"], aliases)).toEqual([
      "shop",
      "src",
    ]);
    const untouched = ["shop", "src"];
    expect(Coverage.projectsFiledUnder(untouched, aliases)).toBe(untouched);
  });

  it("gives universal and tool entries their own rows, and a read project one too", () => {
    const rows = Coverage.coverageRows({
      entries: [
        { name: "u", scope: "universal", projects: [], saved: day(1), modified: day(1) },
        { name: "t", scope: "tool", projects: [], saved: day(100), modified: day(100) },
      ],
      proposals: [{ scope: "universal", projects: [] }],
      reads: { ...everything(["u"]), projects: ["blog", "t3-9a8b"] },
      aliases: Coverage.projectAliases([{ folder: "t3-9a8b", project: "blog" }]),
      nowMs: NOW_MS,
    });
    expect(rows.map((row) => [row.kind, row.name, row.held, row.neverRead, row.proposals])).toEqual(
      [
        ["everywhere", "", 1, 0, 1],
        ["tools", "", 1, 1, 0],
        ["project", "blog", 0, 0, 0],
      ],
    );
    // A worktree a conversation ran in is not a name anything is filed under.
    expect(rows[2]?.names).toEqual(["blog"]);
  });

  it("does not report what the files cannot say", () => {
    const month = day(0).slice(0, 7);
    const [row] = Coverage.coverageRows({
      entries: [
        { name: "a", scope: "universal", projects: [], saved: month, modified: day(2) },
        { name: "b", scope: "universal", projects: [], saved: "2020-01", modified: day(2) },
      ],
      proposals: [],
      reads: { ever: null, recent: null, projects: [] },
      aliases: new Map(),
      nowMs: NOW_MS,
    });
    // A preference learned this month may or may not be seven days old.
    expect(row).toMatchObject({ held: 2, added7d: null, read30d: null, neverRead: null });
  });

  it("counts an entry with no usable date as old once its file is", () => {
    const month = day(0).slice(0, 7);
    const [row] = Coverage.coverageRows({
      entries: [
        { name: "a", scope: "universal", projects: [], saved: "", modified: day(8) },
        { name: "b", scope: "universal", projects: [], saved: month, modified: day(30) },
        { name: "c", scope: "universal", projects: [], saved: day(1), modified: day(1) },
      ],
      proposals: [],
      reads: everything([]),
      aliases: new Map(),
      nowMs: NOW_MS,
    });
    expect(row).toMatchObject({ held: 3, added7d: 1 });
  });
});

describe("readsFromLog", () => {
  const text = [
    logLine(45, "shop", ["old"]),
    logLine(3, "shop", ["new", "old-too"]),
    "not json",
    logLine(1, "", ["new"]),
  ].join("\n");

  it("reads a whole log", () => {
    const reads = Coverage.readsFromLog({ text, truncated: false, nowMs: NOW_MS });
    expect([...(reads.ever ?? [])]).toEqual(["old", "new", "old-too"]);
    expect([...(reads.recent ?? [])]).toEqual(["new", "old-too"]);
    expect(reads.projects).toEqual(["shop"]);
  });

  it("cannot say what was never read from a log's tail, or when there is no log", () => {
    // The tail's first line is torn, and what is left starts inside the 30 days.
    const tail = Coverage.readsFromLog({ text, truncated: true, nowMs: NOW_MS });
    expect(tail.ever).toBeNull();
    expect(tail.recent).toBeNull();
    const covered = Coverage.readsFromLog({
      text: `torn\n${text}`,
      truncated: true,
      nowMs: NOW_MS,
    });
    expect(covered.ever).toBeNull();
    expect([...(covered.recent ?? [])]).toEqual(["new", "old-too"]);
    expect(Coverage.readsFromLog({ text: null, truncated: false, nowMs: NOW_MS })).toEqual({
      ever: null,
      recent: null,
      projects: [],
    });
  });
});

describe("TareLibrary.coverage", () => {
  it.effect("counts what is in force, when it was kept, and what was read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-coverage-" });
      const brain = path.join(home, "brain");
      yield* fs.makeDirectory(path.join(brain, "findings"), { recursive: true });
      yield* fs.makeDirectory(path.join(brain, "preferences"), { recursive: true });
      yield* fs.makeDirectory(path.join(home, "tare"), { recursive: true });
      const finding = (name: string, accepted: string, extra = "") =>
        fs.writeFileString(
          path.join(brain, "findings", `${name}.md`),
          Format.renderFindingFile({
            name,
            scope: "project",
            tools: [],
            projects: ["t3-1f2e"],
            tags: [],
            source: "s",
            accepted,
            reviewBy: day(-90),
            evidenceSha: "",
            commit: "",
            text: `${name} holds.`,
            why: "",
            how: "",
            excerpt: "",
          }).replace("superseded_by: null", `superseded_by: null${extra}`),
        );
      yield* finding("read-lately", day(60));
      yield* finding("never-read", day(3));
      yield* finding("put-away", day(3), "\nstatus: archived");
      const preferencePath = path.join(brain, "preferences", "kept-this-week.md");
      yield* fs.writeFileString(
        preferencePath,
        Format.renderPreferenceFile({
          name: "kept-this-week",
          scope: "universal",
          appliesWhen: ["deploy"],
          tools: [],
          projects: [],
          learned: day(0).slice(0, 7),
          source: "s",
          body: "Ask before deploying.",
        }),
      );
      // Nothing dates this one to a day, but its file has not changed for weeks.
      const oldPath = path.join(brain, "preferences", "long-held.md");
      yield* fs.writeFileString(
        oldPath,
        Format.renderPreferenceFile({
          name: "long-held",
          scope: "universal",
          appliesWhen: ["deploy"],
          tools: [],
          projects: [],
          learned: day(0).slice(0, 7),
          source: "s",
          body: "Deploy from main.",
        }),
      );
      const weeksAgo = (NOW_MS - 20 * DAY_MS) / 1000;
      yield* fs.utimes(oldPath, weeksAgo, weeksAgo);
      const proposal = (id: string, kind: string, projects: ReadonlyArray<string>) =>
        JSON.stringify({ id, kind, text: `${id} text`, at: 1, scope: "project", projects });
      yield* fs.writeFileString(
        path.join(brain, "proposals.jsonl"),
        [
          proposal("aa01", "preference", []),
          proposal("aa02", "finding", ["shop"]),
          proposal("aa03", "finding", ["src"]),
        ].join("\n"),
      );
      yield* fs.writeFileString(
        path.join(brain, "decisions.jsonl"),
        JSON.stringify({
          id: "aa01",
          status: "accepted",
          at: (NOW_MS - 2 * DAY_MS) / 1000,
          written: preferencePath,
        }),
      );
      yield* fs.writeFileString(
        path.join(home, "tare", "injections.jsonl"),
        `${logLine(4, "shop", ["read-lately"])}\n`,
      );
      yield* TestClock.setTime(NOW_MS);
      const library = yield* TareLibrary.make({ claudeHome: home });
      const { rows } = yield* library.coverage(
        Coverage.projectAliases([{ folder: "t3-1f2e", project: "shop" }]),
      );
      expect(rows).toEqual([
        {
          kind: "project",
          name: "shop",
          names: ["shop", "t3-1f2e"],
          held: 2,
          added7d: 1,
          read30d: 1,
          neverRead: 1,
          proposals: 1,
        },
        // The file says only the month; the kept proposal says the day.
        {
          kind: "everywhere",
          name: "",
          names: [],
          held: 2,
          added7d: 1,
          read30d: 0,
          neverRead: 2,
          proposals: 0,
        },
        {
          kind: "project",
          name: "src",
          names: ["src"],
          held: 0,
          added7d: 0,
          read30d: 0,
          neverRead: 0,
          proposals: 1,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
