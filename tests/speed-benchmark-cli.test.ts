import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Fake Pi executable: these integration tests must never make provider requests.
const fakePi = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('fake-pi'); process.exit(0); }
const value = flag => args[args.indexOf(flag) + 1];
fs.appendFileSync(process.env.BENCHMARK_TEST_CALLS, JSON.stringify(args) + '\\n');
const [provider, model] = value('--model').split('/');
const on = value('--fast') === 'on';
const observation = {
  requests: [{ model, provider, thinking: value('--thinking'), serviceTier: process.env.BENCHMARK_TEST_INVALID ? 'wrong' : on ? 'priority' : null }],
  model, provider, stopReason: 'stop', requestMs: on ? 1000 : 2000,
  firstDeltaMs: 50, firstTextMs: 100, textSpanMs: 800, textCharacters: 500,
  inputTokens: 20, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0
};
console.error('PI_FAST_BENCHMARK ' + JSON.stringify(observation));
console.log('const answer = 42;');
`;

function fixture(callback: (dir: string, env: NodeJS.ProcessEnv) => void) {
  const dir = mkdtempSync(join(tmpdir(), "pi-fast-test-"));
  try {
    writeFileSync(join(dir, "pi"), fakePi);
    chmodSync(join(dir, "pi"), 0o755);
    callback(dir, {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      BENCHMARK_TEST_CALLS: join(dir, "calls.jsonl"),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const script = resolve("scripts/e2e-speed-benchmark.ts");

describe("benchmark CLI without live requests", () => {
  it("runs the matrix with balanced measured pairs, saved observations, and a report", () => {
    fixture((dir, env) => {
      const output = join(dir, "results");
      const result = spawnSync(
        "bun",
        [script, "--matrix", "--iterations", "2", "--warmups", "1", "--output-dir", output],
        { env, encoding: "utf8", timeout: 30_000 },
      );
      expect(result.status, result.stderr).toBe(0);
      const samples = readFileSync(join(output, "samples.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(samples).toHaveLength(24);
      expect(samples.filter((sample) => sample.phase === "measured")).toHaveLength(16);
      expect(readFileSync(join(output, "report.md"), "utf8")).toContain("**2.00x**");
      const calls = readFileSync(join(dir, "calls.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as string[]);
      expect(calls).toHaveLength(24);
      for (const args of calls) {
        expect(args).toContain("--no-tools");
        expect(args).toContain("--no-extensions");
        expect(args).toContain("--no-context-files");
        expect(args).toContain("--no-session");
      }
    });
  }, 30_000);

  it("rejects invalid arguments before any Pi calls", () => {
    fixture((dir, env) => {
      for (const args of [
        ["--iterations", "0"],
        ["--warmups", "-1"],
        ["--thinking", "wrong"],
        ["--unknown", "x"],
        ["--matrix", "--model", "openai-codex/gpt-6-astra"],
      ]) {
        const result = spawnSync("bun", [script, ...args, "--output-dir", join(dir, "results")], {
          env,
          encoding: "utf8",
          timeout: 10_000,
        });
        expect(result.status).not.toBe(0);
      }
      expect(existsSync(join(dir, "calls.jsonl"))).toBe(false);
      expect(existsSync(join(dir, "results"))).toBe(false);
    });
  });

  it("stops on a tier mismatch without silently retrying or reporting success", () => {
    fixture((dir, env) => {
      const output = join(dir, "results");
      const result = spawnSync("bun", [script, "--iterations", "2", "--output-dir", output], {
        env: { ...env, BENCHMARK_TEST_INVALID: "1" },
        encoding: "utf8",
        timeout: 10_000,
      });
      expect(result.status).not.toBe(0);
      expect(readFileSync(join(output, "failure.txt"), "utf8")).toContain("Fast request tier");
      expect(readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
      expect(existsSync(join(output, "report.md"))).toBe(false);
      const failedObservation = readFileSync(join(output, "warmup-1-gpt-5.5-medium-off.json"), "utf8");
      const resumeArgs = [script, "--iterations", "2", "--output-dir", output, "--resume"];
      const resumed = spawnSync("bun", resumeArgs, { env, encoding: "utf8", timeout: 10_000 });
      expect(resumed.status, resumed.stderr).toBe(0);
      expect(readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n")).toHaveLength(7);
      expect(readFileSync(join(output, "warmup-1-gpt-5.5-medium-off.json"), "utf8")).toBe(failedObservation);
      expect(existsSync(join(output, "warmup-1-gpt-5.5-medium-off.attempt-2.json"))).toBe(true);
      expect(existsSync(join(output, "failure.txt"))).toBe(false);
      expect(readFileSync(join(output, "report.md"), "utf8")).toContain("explicitly resumed");
      // A finished run can be re-summarized without spending more usage.
      expect(spawnSync("bun", resumeArgs, { env, encoding: "utf8", timeout: 10_000 }).status).toBe(0);
      expect(readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n")).toHaveLength(7);
      const mismatch = spawnSync("bun", [...resumeArgs, "--iterations", "3"], {
        env,
        encoding: "utf8",
        timeout: 10_000,
      });
      expect(mismatch.status).not.toBe(0);
      expect(mismatch.stderr).toContain("Resume configuration mismatch");
      expect(readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n")).toHaveLength(7);
    });
  });
});
