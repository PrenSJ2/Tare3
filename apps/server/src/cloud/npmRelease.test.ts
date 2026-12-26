import { expect, it } from "@effect/vitest";
import { ServerNpmReleaseError } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";

import * as NpmRelease from "./npmRelease.ts";

const nightly = "0.1.5-nightly.20261030.1";
const stable = "0.1.4";
const index = (tags: ReadonlyArray<string | { tag: string; draft: boolean }>) =>
  JSON.stringify(
    tags.map((tag) =>
      typeof tag === "string" ? { tag_name: tag } : { tag_name: tag.tag, draft: tag.draft },
    ),
  );

const makeService = (respond: (url: string) => Response | "stall") =>
  Effect.gen(function* () {
    const urls: string[] = [];
    const service = yield* NpmRelease.make().pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          urls.push(request.url);
          const response = respond(request.url);
          return response === "stall"
            ? Effect.never
            : Effect.succeed(HttpClientResponse.fromWeb(request, response));
        }),
      ),
    );
    return { service, urls };
  });

const page = (url: string) => Number(new URL(url).searchParams.get("page"));

it.effect.each([
  { spec: "latest", version: stable },
  { spec: "nightly", version: nightly },
  { spec: stable, version: stable },
])("reads $spec from Tare3's GitHub releases, never npm", (fixture) =>
  Effect.gen(function* () {
    const { service, urls } = yield* makeService(
      (url) => new Response(page(url) === 1 ? index([`v${nightly}`, `v${stable}`]) : "[]"),
    );
    expect(yield* service.get({ spec: fixture.spec })).toEqual({ version: fixture.version });
    expect(yield* service.get({ spec: fixture.spec })).toEqual({ version: fixture.version });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^https:\/\/api\.github\.com\/repos\/PrenSJ2\/Tare3\/releases\?/);
    expect(urls.some((url) => url.includes("npmjs"))).toBe(false);
    yield* TestClock.adjust("1 minute");
    yield* service.get({ spec: fixture.spec });
    expect(urls).toHaveLength(2);
  }),
);

it.effect("pages until the track has a release, and skips drafts", () =>
  Effect.gen(function* () {
    const { service, urls } = yield* makeService((url) =>
      page(url) === 1
        ? new Response(index([`v${nightly}`, { tag: `v${stable}`, draft: true }]))
        : page(url) === 2
          ? new Response(index(["v0.1.3"]))
          : new Response("[]"),
    );
    expect(yield* service.get({ spec: "latest" })).toEqual({ version: "0.1.3" });
    expect(yield* service.get({ spec: stable })).toBeNull();
    expect(urls.map(page)).toEqual([1, 2, 1, 2, 3]);
  }),
);

it.effect("treats a missing repository or empty index as unpublished", () =>
  Effect.gen(function* () {
    const missing = yield* makeService(() => new Response("{}", { status: 404 }));
    expect(yield* missing.service.get({ spec: "latest" })).toBeNull();
    const empty = yield* makeService(() => new Response("[]"));
    expect(yield* empty.service.get({ spec: "nightly" })).toBeNull();
  }),
);

it.effect("reports an unavailable lookup rather than an unpublished release", () =>
  Effect.gen(function* () {
    const limited = yield* makeService(() => new Response("sensitive", { status: 403 }));
    const found = yield* limited.service.get({ spec: "latest" }).pipe(Effect.result);
    expect(Result.isFailure(found)).toBe(true);
    if (Result.isFailure(found)) {
      expect(found.failure).toBeInstanceOf(ServerNpmReleaseError);
      expect(found.failure.message).not.toContain("sensitive");
    }
    const stalledService = yield* makeService(() => "stall");
    const stalled = yield* stalledService.service
      .get({ spec: "latest" })
      .pipe(Effect.result, Effect.forkChild);
    yield* TestClock.adjust("15 seconds");
    expect(Result.isFailure(yield* Fiber.join(stalled))).toBe(true);
  }),
);

it.effect("retries a failed lookup instead of caching the failure", () =>
  Effect.gen(function* () {
    let calls = 0;
    const { service } = yield* makeService(() => {
      calls += 1;
      return calls === 1
        ? new Response("unavailable", { status: 503 })
        : new Response(index([`v${stable}`]));
    });
    const first = yield* service.get({ spec: "latest" }).pipe(Effect.result);
    expect(Result.isFailure(first)).toBe(true);
    expect(yield* service.get({ spec: "latest" })).toEqual({ version: stable });
    expect(calls).toBe(2);
  }),
);

it.effect.each(["--registry=https://example.com"])(
  "rejects invalid release specs before any request: %s",
  (spec) =>
    Effect.gen(function* () {
      const { service, urls } = yield* makeService(() => new Response("[]"));
      expect(Result.isFailure(yield* service.get({ spec }).pipe(Effect.result))).toBe(true);
      expect(urls).toEqual([]);
    }),
);
