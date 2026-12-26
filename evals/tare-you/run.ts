#!/usr/bin/env node
import { sampleRun } from "../shared/sampleRun.ts";
import { cases } from "./cases.ts";
import { grade, promptFor } from "./grade.ts";

await sampleRun({ cases, asks: (entry) => ({ input: promptFor(entry) }), grade });
