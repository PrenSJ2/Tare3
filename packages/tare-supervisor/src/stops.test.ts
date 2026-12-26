import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { gitOutput, golden, type PythonStop } from "../test/golden.ts";
import * as Agenda from "./agenda.ts";
import { conversation, lastAssistantText, turnsFromClaudeTranscriptText } from "./conversation.ts";
import { decide, noAnswerNotice, RUNAWAY_LIMIT } from "./decide.ts";
import * as DecisionLog from "./decisionLog.ts";
import {
  endingVerdict,
  historyLines,
  idleHandbackWhy,
  NO_ANSWER_WHY,
  noteIdle,
  ranAnything,
  readEnding,
  toldSince,
  withAgendaItems,
  withoutRepeat,
} from "./ending.ts";
import { REPOSITORY_GIT, repositoryState } from "./gitState.ts";
import * as Persona from "./persona.ts";
import { endingPrompt, reviewPrompt, SELF_HOLD_RULE } from "./prompts.ts";
import { pythonJsonAscii } from "./python.ts";
import { asInstruction, keepsGoing, parse, screen, stopNotice, type Verdict } from "./screen.ts";

const tell = (text: string) => pythonJsonAscii({ systemMessage: text });

// The Python's Stop hook was run over these stops (`fixtures/generate.py`), the model's answer
// supplied. Composing the rules here in the hook's order must tell each session the same thing
// and leave the same log and agenda behind.
describe("whole stops, against the Python hook", () => {
  it.effect("tells each session what the Python told it, and records the same", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-supervisor-" });
      const { repo, plan, git, strategy_before, stops, log, strategy } = golden.stops;
      const swarm = path.join(home, "swarm");
      yield* fs.makeDirectory(path.join(swarm, "personas"), { recursive: true });
      yield* fs.writeFileString(path.join(swarm, "strategy.json"), strategy_before);
      yield* fs.writeFileString(path.join(home, golden.profile.file), golden.profile.text);
      const agenda = yield* Agenda.make({ claudeHome: home });
      const project = path.basename(repo);
      const state = repositoryState(gitOutput(REPOSITORY_GIT, git));
      const transcripts = new Map<string, string | null>();
      const continues = new Map<string, number>();
      const idle = new Map<string, number>();

      const run = Effect.fn("test.stop")(function* (stop: PythonStop) {
        const { session, level } = stop;
        const held = stop.transcript_reset ? "" : (transcripts.get(session) ?? "");
        const transcript = stop.transcript_added === null ? null : held + stop.transcript_added;
        transcripts.set(session, transcript);
        const turns = transcript === null ? [] : turnsFromClaudeTranscriptText(transcript);
        const { opening, tail } = conversation(turns, stop.last_message);
        const profile = yield* Persona.load(home, repo);
        const count = (continues.get(session) ?? 0) + stop.rounds_before;
        expect(count).toBe(stop.continues);
        const at = { repo, session, level, continues: count };

        const decided = (verdict: Verdict, notice: string) => {
          continues.set(session, keepsGoing(verdict) ? count + 1 : 0);
          return keepsGoing(verdict)
            ? { rc: 2, stdout: "", stderr: asInstruction(verdict), asked: true }
            : { rc: 0, stdout: tell(notice), stderr: "", asked: true };
        };
        const handedBack = Effect.fn("test.handedBack")(function* (why: string, asked: boolean) {
          continues.set(session, 0);
          yield* DecisionLog.append(home, DecisionLog.handbackEntry(at, why));
          const verdict: Verdict = { action: "handback", message: "", why };
          return { rc: 0, stdout: tell(stopNotice(verdict)), stderr: "", asked };
        });

        if (level === "medium") {
          const prompt = reviewPrompt({
            repo: project,
            level,
            profile,
            opening,
            git: state,
            plan,
            tail,
            round: count,
          });
          if (stop.prompt !== null) expect(prompt).toBe(stop.prompt);
          const answer = parse(stop.raw ?? "");
          if (answer === null) {
            const decision = decide(lastAssistantText(turns), count);
            continues.set(session, decision.keepGoing ? count + 1 : 0);
            return decision.keepGoing
              ? { rc: 2, stdout: "", stderr: decision.instruction, asked: true }
              : { rc: 0, stdout: tell(noAnswerNotice(decision)), stderr: "", asked: true };
          }
          const verdict = screen(answer, { continuesSoFar: count, limit: RUNAWAY_LIMIT, level });
          yield* DecisionLog.append(home, DecisionLog.verdictEntry(at, verdict));
          return decided(verdict, stopNotice(verdict));
        }

        const guard = noteIdle({
          continues: count,
          ran: transcript === null || ranAnything(turns),
          idle: idle.get(session) ?? 0,
        });
        idle.set(session, guard.idle);
        if (guard.handBack) {
          return yield* handedBack(idleHandbackWhy(lastAssistantText(turns)), false);
        }
        const told = toldSince(yield* DecisionLog.recent(home, 400), session, 0);
        const prompt = endingPrompt({
          project,
          round: count + 1,
          transcript: transcript === null ? "" : "<TRANSCRIPT>",
          profile,
          opening,
          state,
          tail,
          history: historyLines(told),
          agenda: Agenda.renderAgenda(yield* agenda.items(repo)),
        });
        if (stop.prompt !== null) expect(prompt.replace(SELF_HOLD_RULE, "")).toBe(stop.prompt);
        const answer = readEnding(stop.raw);
        if (answer === null) return yield* handedBack(NO_ANSWER_WHY, true);
        const checked = withoutRepeat(answer, told);
        const said =
          checked.answer === "next" && checked.items
            ? withAgendaItems(checked, yield* agenda.give(repo, checked.items, session))
            : checked;
        const verdict = endingVerdict(said, count);
        yield* DecisionLog.append(home, DecisionLog.verdictEntry(at, verdict, said));
        return decided(verdict, stopNotice(verdict, said.answer === "waiting"));
      });

      for (const [index, stop] of stops.entries()) {
        yield* TestClock.setTime(Date.parse(stop.at));
        expect(yield* run(stop), `stop ${index} (${stop.session})`).toEqual({
          rc: stop.rc,
          stdout: stop.stdout,
          stderr: stop.stderr,
          asked: stop.asked,
        });
      }
      expect(yield* fs.readFileString(path.join(swarm, "supervisor.jsonl"))).toBe(log);
      expect(yield* fs.readFileString(path.join(swarm, "strategy.json"))).toBe(strategy);
      for (const { repo: given, slug } of golden.slug) {
        expect(Persona.slug(path.resolve(given)), given).toBe(slug);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
