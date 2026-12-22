#!/usr/bin/env node
import { sampleRun } from "../shared/sampleRun.ts";
import { cases } from "./cases.ts";
import { asksFor } from "./grade.ts";

await sampleRun({
  cases,
  asks: asksFor,
  grade: (entry, reply) => ({ passed: entry.passes(reply), reply }),
});
