// Answers `server.getNpmRelease`. T3 publishes its server as the npm package `t3`, but Tare3 does not
// publish to npm: its builds live on PrenSJ2/Tare3's GitHub releases, which `t3 update` installs
// from. So the newest release on a track is read from that release index, never from npm.
import {
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  type ServerNpmRelease,
} from "@t3tools/contracts/server";
import { cliReleaseIndexPageUrl, newestCliReleaseVersion } from "@t3tools/shared/cliRelease";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const ReleaseIndex = Schema.Array(
  Schema.Struct({
    tag_name: Schema.String,
    draft: Schema.optional(Schema.Boolean),
  }),
);
const decodeReleaseIndex = Schema.decodeUnknownEffect(Schema.fromJsonString(ReleaseIndex));
const decodeInput = Schema.decodeUnknownEffect(ServerNpmReleaseInput);

const RELEASE_INDEX_MAX_PAGES = 10;
const RELEASE_INDEX_TIMEOUT = Duration.seconds(15);

export class NpmRelease extends Context.Service<
  NpmRelease,
  {
    readonly get: (
      input: ServerNpmReleaseInput,
    ) => Effect.Effect<ServerNpmRelease | null, ServerNpmReleaseError>;
  }
>()("t3/cloud/npmRelease") {}

/** The release `spec` names: the newest on a track, or one exact version. */
const findRelease = (
  releases: ReadonlyArray<{ readonly tag_name: string; readonly draft?: boolean | undefined }>,
  spec: string,
): string | undefined => {
  if (spec === "latest") return newestCliReleaseVersion(releases, "stable");
  if (spec === "nightly") return newestCliReleaseVersion(releases, "nightly");
  return releases.some((release) => release.draft !== true && release.tag_name === `v${spec}`)
    ? spec
    : undefined;
};

export const make = Effect.fn("NpmRelease.make")(function* () {
  const http = yield* HttpClient.HttpClient;
  const unreachable = new ServerNpmReleaseError({
    reason: "Tare3's GitHub releases could not be reached.",
  });
  const malformed = new ServerNpmReleaseError({
    reason: "Tare3's release index had an unexpected shape.",
  });
  const readPage = Effect.fn("NpmRelease.readPage")(function* (page: number) {
    const response = yield* http
      .execute(
        HttpClientRequest.get(cliReleaseIndexPageUrl(page)).pipe(
          HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
        ),
      )
      .pipe(Effect.mapError(() => unreachable));
    // A repository without releases (or not visible) has nothing to offer.
    if (response.status === 404) return [];
    if (response.status < 200 || response.status >= 300) return yield* unreachable;
    const body = yield* response.text.pipe(Effect.mapError(() => unreachable));
    return yield* decodeReleaseIndex(body).pipe(
      Effect.tapError((error) => Effect.logInfo("Tare3 release index was malformed", { error })),
      Effect.mapError(() => malformed),
    );
  });
  const cache = yield* Cache.makeWith(
    Effect.fn("NpmRelease.lookup")(
      function* (spec: string) {
        for (let page = 1; page <= RELEASE_INDEX_MAX_PAGES; page += 1) {
          const releases = yield* readPage(page);
          const version = findRelease(releases, spec);
          if (version !== undefined) return { version } satisfies ServerNpmRelease;
          if (releases.length === 0) break;
        }
        return null;
      },
      Effect.timeoutOrElse({
        duration: RELEASE_INDEX_TIMEOUT,
        orElse: () => Effect.fail(unreachable),
      }),
    ),
    {
      capacity: 32,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.minutes(1) : Duration.zero),
    },
  );
  return NpmRelease.of({
    get: Effect.fn("NpmRelease.get")(function* (input) {
      const { spec } = yield* decodeInput(input).pipe(
        Effect.mapError(
          // oxlint-disable-next-line t3code/require-error-cause -- RPC wire error with no cause field; the reason already names the invalid input
          () => new ServerNpmReleaseError({ reason: "Invalid release version or track." }),
        ),
      );
      return yield* Cache.get(cache, spec);
    }),
  });
});

export const layer = Layer.effect(NpmRelease, make());
