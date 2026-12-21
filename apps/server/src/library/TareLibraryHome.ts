import * as NodeOS from "node:os";

import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

/** tare's files live where the Python tare looks: `TARE_HOME`, else `~/.claude`. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const override = yield* Config.option(Config.NonEmptyString("TARE_HOME"));
    const claudeHome = Option.match(
      Option.filter(override, (value) => value.trim() !== ""),
      {
        onNone: () => path.join(NodeOS.homedir(), ".claude"),
        onSome: (value) => value,
      },
    );
    return TareLibrary.layer({ claudeHome });
  }),
);
