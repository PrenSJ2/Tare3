/**
 * What tare knows of the developer in every project, for the Library's You page: the profile the
 * orchestrator and the supervisor are given, the repositories whose own profile wins over it, and
 * the pass that proposes new traits (`YouPass`).
 */
import {
  TARE_YOU_PROFILE_BUDGET,
  type TareYouProfile,
  type TareYouProject,
  type TareYouStatus,
} from "@t3tools/contracts/tare/you";
import { type TareLibraryError } from "@t3tools/contracts/tareLibrary";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import { isThrowawayFolder, personaHeader, youProfile } from "@t3tools/tare-library/you";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as TareEngine from "./TareEngine.ts";
import * as YouPass from "./YouPass.ts";

export class TareYou extends Context.Service<
  TareYou,
  {
    readonly profile: Effect.Effect<TareYouProfile, TareLibraryError>;
    readonly status: Effect.Effect<TareYouStatus>;
    /** Start a pass unless one is running, and answer with the status at once. */
    readonly learnNow: Effect.Effect<TareYouStatus>;
  }
>()("t3/tare/TareYou") {}

export const make = Effect.fn("TareYou.make")(function* (options: { readonly claudeHome: string }) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const library = yield* TareLibrary.TareLibrary;
  const pass = yield* YouPass.YouPass;
  const personasDir = path.join(options.claudeHome, "swarm", "personas");

  /** The per-repository profiles, by name. One nobody can read is left out. */
  const projects = Effect.gen(function* () {
    const names = yield* fs
      .readDirectory(personasDir)
      .pipe(Effect.orElseSucceed((): string[] => []));
    const found: TareYouProject[] = [];
    for (const fileName of names.toSorted()) {
      const stem = fileName.endsWith(".md") ? fileName.slice(0, -3) : "";
      if (!stem || isThrowawayFolder(stem)) continue;
      const text = yield* fs.readFileString(path.join(personasDir, fileName)).pipe(Effect.option);
      if (Option.isNone(text)) continue;
      // A profile the developer rewrote from the top still overrides; its file name stands in.
      found.push(personaHeader(text.value) ?? { name: stem, builtOn: null, replies: null });
    }
    return found.toSorted((a, b) => a.name.localeCompare(b.name));
  });

  const profile: TareYou["Service"]["profile"] = Effect.gen(function* () {
    const { entries } = yield* library.listMemory;
    const composed = youProfile(entries);
    return {
      ...composed,
      chars: composed.text.length,
      budget: TARE_YOU_PROFILE_BUDGET,
      projects: yield* projects,
    };
  }).pipe(Effect.withSpan("TareYou.profile"));

  return TareYou.of({
    profile,
    status: pass.status,
    learnNow: pass.runNow.pipe(Effect.andThen(pass.status), Effect.withSpan("TareYou.learnNow")),
  });
});

export const layer = Layer.effect(
  TareYou,
  Effect.gen(function* () {
    return yield* make({ claudeHome: yield* TareEngine.tareHome });
  }),
);
