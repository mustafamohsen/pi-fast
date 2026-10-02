import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  type Configuration,
  type FastMode,
  MATRIX,
  median,
  type Observation,
  PROMPT,
  pairedSpeedup,
  percentile,
  type Sample,
  SYSTEM_PROMPT,
  schedule,
  TELEMETRY_PREFIX,
  type Thinking,
  validateObservation,
  validateResume,
} from "./benchmark/core.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
interface Args {
  iterations: number;
  warmups: number;
  configurations: Configuration[];
  prompt: string;
  extension: string;
  timeoutMs: number;
  outputDir: string;
  resume: boolean;
}
function parseArgs(): Args {
  let matrix = false;
  let model = "openai-codex/gpt-5.5";
  let thinking: Thinking = "medium";
  const args: Args = {
    resume: false,
    iterations: 5,
    warmups: 1,
    configurations: [],
    prompt: PROMPT,
    extension: join(root, "extensions/fast-mode.ts"),
    timeoutMs: 180_000,
    outputDir: join(root, "benchmark-results", new Date().toISOString().replaceAll(":", "-")),
  };
  const argv = process.argv.slice(2).filter((arg) => arg !== "--");
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === "--resume") {
      args.resume = true;
      continue;
    }
    if (flag === "--matrix") {
      matrix = true;
      continue;
    }
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    switch (flag) {
      case "--iterations":
        args.iterations = Number(value);
        break;
      case "--warmups":
        args.warmups = Number(value);
        break;
      case "--model":
        model = value;
        break;
      case "--thinking":
        if (!["low", "medium", "high"].includes(value)) throw new Error("Thinking must be low, medium, or high");
        thinking = value as Thinking;
        break;
      case "--prompt":
        args.prompt = value;
        break;
      case "--extension":
        args.extension = resolve(value);
        break;
      case "--timeout-ms":
        args.timeoutMs = Number(value);
        break;
      case "--output-dir":
        args.outputDir = resolve(value);
        break;
      default:
        throw new Error(`Unknown argument: ${flag}`);
    }
  }
  for (const key of ["iterations", "warmups", "timeoutMs"] as const) {
    if (!Number.isSafeInteger(args[key]) || args[key] < (key === "warmups" ? 0 : 1)) throw new Error(`Invalid ${key}`);
  }
  if (matrix && (argv.includes("--model") || argv.includes("--thinking")))
    throw new Error("--matrix cannot be combined with --model/--thinking");
  if (args.resume && !argv.includes("--output-dir")) throw new Error("--resume requires --output-dir");
  args.configurations = matrix ? MATRIX : [{ model, thinking }];
  for (const config of args.configurations) {
    if (!/^openai-codex\/[^/]+$/.test(config.model)) throw new Error("Use an exact openai-codex/model ID");
  }
  return args;
}

function runPi(
  args: Args,
  config: Configuration,
  mode: FastMode,
  phase: Sample["phase"],
  iteration: number,
  cwd: string,
): Sample {
  const baseId = `${phase}-${iteration}-${config.model.split("/")[1]}-${config.thinking}-${mode}`;
  let id = baseId;
  for (
    let attempt = 2;
    existsSync(join(args.outputDir, `${id}.json`)) || existsSync(join(args.outputDir, `${id}.txt`));
    attempt++
  ) {
    id = `${baseId}.attempt-${attempt}`;
  }
  const start = performance.now();
  const result = spawnSync(
    "pi",
    [
      "--no-extensions",
      "-e",
      args.extension,
      "-e",
      join(root, "scripts/benchmark/observer.ts"),
      "--no-skills",
      "--no-prompt-templates",
      "--no-context-files",
      "--no-themes",
      "--no-tools",
      "--no-approve",
      "--offline",
      "--model",
      config.model,
      "--thinking",
      config.thinking,
      "--fast",
      mode,
      "--fast-verbose",
      "0",
      "--no-session",
      "--system-prompt",
      SYSTEM_PROMPT,
      "--mode",
      "text",
      "-p",
      "--",
      args.prompt,
    ],
    {
      cwd,
      encoding: "utf8",
      timeout: args.timeoutMs,
      killSignal: "SIGKILL",
      maxBuffer: 8 * 1024 * 1024,
      env: process.env,
    },
  );
  const wallMs = performance.now() - start;
  // Keep final answers for manual inspection, never execute generated code.
  writeFileSync(join(args.outputDir, `${id}.txt`), result.stdout ?? "");
  const observations = (result.stderr ?? "")
    .split("\n")
    .filter((line) => line.startsWith(TELEMETRY_PREFIX))
    .map((line) => JSON.parse(line.slice(TELEMETRY_PREFIX.length)) as Observation);
  // No raw stderr is saved: a third-party provider could put sensitive data in diagnostics.
  writeFileSync(
    join(args.outputDir, `${id}.json`),
    `${JSON.stringify({ wallMs, exitCode: result.status, signal: result.signal, observations }, null, 2)}\n`,
  );
  if (result.error || result.status !== 0)
    throw new Error(`${id}: process failed (${result.error?.message ?? result.status}); inspect saved answer/metadata`);
  if (observations.length !== 1)
    throw new Error(`${id}: expected one assistant completion, got ${observations.length}`);
  validateObservation(observations[0], config, mode);
  return { ...config, mode, phase, iteration, wallMs, observation: observations[0] };
}

function report(args: Args, samples: Sample[]): string {
  const lines = [
    "# Fast mode latency benchmark",
    "",
    `Measured pairs per configuration: ${args.iterations}. Warmup pairs: ${args.warmups}.`,
    "",
    "| Model / reasoning | Fast | n | Request median (s) | Request p95 (s) | First text median (s) | Wall median (s) | Output tokens median | Effective output tok/s |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const config of args.configurations) {
    for (const mode of ["off", "on"] as const) {
      const runs = samples.filter(
        (s) => s.phase === "measured" && s.model === config.model && s.thinking === config.thinking && s.mode === mode,
      );
      const durations = runs.map((s) => s.observation.requestMs);
      lines.push(
        `| ${config.model.split("/")[1]} / ${config.thinking} | ${mode} | ${runs.length} | ${(median(durations) / 1000).toFixed(2)} | ${(percentile(durations, 95) / 1000).toFixed(2)} | ${(median(runs.map((s) => s.observation.firstTextMs ?? 0)) / 1000).toFixed(2)} | ${(median(runs.map((s) => s.wallMs)) / 1000).toFixed(2)} | ${median(runs.map((s) => s.observation.outputTokens)).toFixed(0)} | ${median(runs.map((s) => s.observation.outputTokens / (s.observation.requestMs / 1000))).toFixed(1)} |`,
      );
    }
  }
  lines.push(
    "",
    "## Paired request-time speedup (off / on)",
    "",
    "Values above 1 mean Fast was faster. Bootstrap intervals are exploratory, not guarantees.",
    "",
  );
  for (const config of args.configurations) {
    const speedup = pairedSpeedup(samples, config);
    lines.push(
      `- ${config.model.split("/")[1]} / ${config.thinking}: **${speedup.medianRatio.toFixed(2)}x** (paired median; bootstrap 95% interval ${speedup.lower95.toFixed(2)}–${speedup.upper95.toFixed(2)}x).`,
    );
  }
  lines.push(
    "",
    "## Method and limitations",
    "",
    "- Sequential fresh Pi processes with no tools, context files, skills, or other extensions. Same prompt/system prompt throughout; CLI overrides leave saved Fast configuration unchanged.",
    "- Each round rotates configuration order and alternates on/off within pairs. Warmups are excluded. Prompt cache is not cleared; cache-token counts are retained in samples.jsonl.",
    "- Observer runs after pi-fast and checks exact model/provider, reasoning effort, and service_tier (priority on, null off). This verifies the outgoing request, not backend tier acceptance or billing.",
    "- Request time runs from before_provider_request to completed assistant message; wall time also includes Pi startup and shutdown. First text is the first visible text delta, not the first hidden reasoning token.",
    "- Effective output tok/s divides provider-reported output tokens (which may include hidden reasoning) by full request time. It is NOT pure visible-token decoding throughput. Text streaming span and character count are in samples.jsonl.",
    "- One coding prompt tests latency, not broad model quality. Output length/reasoning can vary; answers are saved but not executed or scored. Ten samples do not provide a stable tail-latency estimate (p95 is effectively the maximum).",
    "- No automatic replacement samples: timeout, retries, tier mismatch, or unsuccessful completion stop the run and preserve partial artifacts. Provider-internal transport retries may not be observable.",
    ...(existsSync(join(args.outputDir, "resumes.jsonl"))
      ? [
          "- This run was explicitly resumed after interruption. See resumes.jsonl, archived failure notes, and attempt-suffixed observations for excluded attempts. Only valid samples enter latency statistics; failures still consume usage.",
        ]
      : []),
    "",
  );
  return lines.join("\n");
}

function main(): void {
  const args = parseArgs();
  const version = spawnSync("pi", ["--version"], { encoding: "utf8" });
  if (version.status !== 0) throw new Error("Cannot determine Pi version");
  const runs = schedule(args.configurations, args.warmups, args.iterations);
  let samples: Sample[] = [];
  if (args.resume) {
    const manifest = JSON.parse(readFileSync(join(args.outputDir, "manifest.json"), "utf8"));
    for (const key of ["iterations", "warmups", "configurations", "prompt", "extension", "timeoutMs"] as const) {
      if (JSON.stringify(manifest[key]) !== JSON.stringify(args[key]))
        throw new Error(`Resume configuration mismatch: ${key}`);
    }
    if (manifest.piVersion !== version.stdout.trim() || manifest.systemPrompt !== SYSTEM_PROMPT) {
      throw new Error("Resume Pi version/system prompt mismatch");
    }
    const samplesPath = join(args.outputDir, "samples.jsonl");
    samples = existsSync(samplesPath)
      ? readFileSync(samplesPath, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Sample)
      : [];
    validateResume(samples, runs);
    const resumedAt = new Date().toISOString();
    if (existsSync(join(args.outputDir, "failure.txt"))) {
      renameSync(
        join(args.outputDir, "failure.txt"),
        join(args.outputDir, `failure-before-resume-${resumedAt.replaceAll(":", "-")}.txt`),
      );
    }
    appendFileSync(
      join(args.outputDir, "resumes.jsonl"),
      `${JSON.stringify({ resumedAt, completedSamples: samples.length, remainingSamples: runs.length - samples.length })}\n`,
    );
  } else {
    // Refuse to mix results or overwrite a previous benchmark.
    mkdirSync(dirname(args.outputDir), { recursive: true });
    mkdirSync(args.outputDir);
    writeFileSync(
      join(args.outputDir, "manifest.json"),
      `${JSON.stringify({ ...args, startedAt: new Date().toISOString(), piVersion: version.stdout.trim(), systemPrompt: SYSTEM_PROMPT }, null, 2)}\n`,
    );
  }
  const cwd = mkdtempSync(join(tmpdir(), "pi-fast-benchmark-"));
  console.log(`Results: ${args.outputDir}`);
  console.log(`Remaining samples: ${runs.length - samples.length}. Saved Fast settings will not be changed.`);
  try {
    for (const run of runs.slice(samples.length)) {
      console.log(`START ${run.phase} ${run.iteration} ${run.model}:${run.thinking} fast=${run.mode}`);
      const sample = runPi(args, run, run.mode, run.phase, run.iteration, cwd);
      samples.push(sample);
      appendFileSync(join(args.outputDir, "samples.jsonl"), `${JSON.stringify(sample)}\n`);
      console.log(
        `DONE request=${(sample.observation.requestMs / 1000).toFixed(2)}s firstText=${((sample.observation.firstTextMs ?? 0) / 1000).toFixed(2)}s outputTokens=${sample.observation.outputTokens}`,
      );
    }
    const markdown = report(args, samples);
    writeFileSync(join(args.outputDir, "report.md"), markdown);
    console.log(markdown);
  } catch (error) {
    writeFileSync(join(args.outputDir, "failure.txt"), `${String(error)}\n`);
    throw error;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Importing helpers in tests must never initiate paid requests.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
