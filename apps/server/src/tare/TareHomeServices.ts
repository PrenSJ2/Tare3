/**
 * tare's file-backed services, each built once over the one tare home. The runtime and the
 * contributors under `TareThreads` are given this same layer, so nothing builds a second instance:
 * each service queues its own writes in-process, and two instances would race on one file.
 */
import * as TareCapabilities from "@t3tools/tare-capabilities/TareCapabilities";
import * as Learner from "@t3tools/tare-learner/Learner";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Agenda from "@t3tools/tare-supervisor/agenda";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as TareLibraryHome from "../library/TareLibraryHome.ts";
import * as TareEngine from "./TareEngine.ts";

const atHome = <A, E, R>(
  make: (options: { readonly claudeHome: string }) => Layer.Layer<A, E, R>,
) => Layer.unwrap(Effect.map(TareEngine.tareHome, (claudeHome) => make({ claudeHome })));

export const layer = Layer.mergeAll(
  TareLibraryHome.layer,
  TareMemory.layer.pipe(Layer.provide(TareLibraryHome.layer)),
  atHome(TareCapabilities.layer),
  atHome(Learner.layer),
  atHome(Agenda.layer),
);
