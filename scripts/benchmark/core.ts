export type FastMode = "off" | "on";
export type Thinking = "low" | "medium" | "high";
export interface Configuration {
  model: string;
  thinking: Thinking;
}
export const MATRIX: Configuration[] = [
  { model: "openai-codex/gpt-6-astra", thinking: "high" },
  { model: "openai-codex/gpt-6.1-sol", thinking: "low" },
  { model: "openai-codex/gpt-6.1-sol", thinking: "medium" },
  { model: "openai-codex/gpt-6.1-sol", thinking: "high" },
];
export const PROMPT = `Write a self-contained JavaScript implementation of scheduleTasks(tasks).
Each task is { id: string, dependencies: string[] }. Return task IDs in topological order,
always choosing the lexicographically smallest currently ready ID (JavaScript string comparison).
Reject duplicate IDs, unknown dependencies, self-dependencies, and cycles with Error.
Treat repeated dependencies as a single edge; do not mutate the input. Empty input returns [].
Use a binary min-heap so complexity is O((V + E) log V), with O(V + E) space.
Include six concise assertions covering an ordinary DAG, tie-breaking, repeated dependencies,
empty input, an unknown dependency, and a cycle. Return only executable JavaScript, without
Markdown fences, explanation, imports, or external dependencies. Keep the implementation under 140 lines.`;
export const SYSTEM_PROMPT = "You are a coding assistant. Solve the supplied task directly. No tools are available.";
export const TELEMETRY_PREFIX = "PI_FAST_BENCHMARK ";

export interface RequestObservation {
  model?: string;
  provider?: string;
  serviceTier?: unknown;
  thinking?: unknown;
}
export interface Observation {
  requests: RequestObservation[];
  requestMs: number;
  firstDeltaMs: number | null;
  firstTextMs: number | null;
  textSpanMs: number | null;
  textCharacters: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  model: string;
  provider: string;
  stopReason: string;
}
export interface Sample extends Configuration {
  mode: FastMode;
  phase: "warmup" | "measured";
  iteration: number;
  wallMs: number;
  observation: Observation;
}

export function modeOrder(iteration: number, configurationIndex: number): FastMode[] {
  return (iteration + configurationIndex) % 2 === 0 ? ["off", "on"] : ["on", "off"];
}

export type ScheduledRun = Configuration & Pick<Sample, "mode" | "phase" | "iteration">;

export function schedule(configurations: Configuration[], warmups: number, iterations: number): ScheduledRun[] {
  const runs: ScheduledRun[] = [];
  for (const phase of ["warmup", "measured"] as const) {
    const count = phase === "warmup" ? warmups : iterations;
    for (let round = 0; round < count; round++) {
      for (let offset = 0; offset < configurations.length; offset++) {
        const index = (round + offset) % configurations.length;
        for (const mode of modeOrder(round, index)) {
          runs.push({ ...configurations[index], mode, phase, iteration: round + 1 });
        }
      }
    }
  }
  return runs;
}

export function validateResume(samples: Sample[], runs: ScheduledRun[]): void {
  if (samples.length > runs.length) throw new Error("Too many saved samples");
  samples.forEach((sample, index) => {
    const expected = runs[index];
    for (const key of ["model", "thinking", "mode", "phase", "iteration"] as const) {
      if (sample[key] !== expected[key]) throw new Error(`Saved sample ${index} does not match the schedule`);
    }
    validateObservation(sample.observation, expected, expected.mode);
  });
}

export function median(values: number[]): number {
  if (!values.length) throw new Error("Cannot summarize empty samples");
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function percentile(values: number[], percent: number): number {
  if (!values.length) throw new Error("Cannot summarize empty samples");
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil((percent / 100) * sorted.length) - 1))];
}

export function validateObservation(observation: Observation, config: Configuration, mode: FastMode): void {
  const [provider, model] = config.model.split("/");
  if (observation.requests.length !== 1)
    throw new Error("Expected exactly one request; retries invalidate this sample");
  const request = observation.requests[0];
  if (
    request.model !== model ||
    request.provider !== provider ||
    observation.model !== model ||
    observation.provider !== provider
  )
    throw new Error("Resolved model/provider does not match the requested configuration");
  if (request.thinking !== config.thinking) throw new Error("Requested reasoning effort was not applied");
  if (request.serviceTier !== (mode === "on" ? "priority" : null)) {
    throw new Error("Fast request tier was not applied (expected priority on, explicit null off)");
  }
  if (observation.stopReason !== "stop") throw new Error(`Unsuccessful completion: ${observation.stopReason}`);
  if (
    !Number.isFinite(observation.requestMs) ||
    observation.requestMs <= 0 ||
    observation.firstTextMs === null ||
    observation.firstTextMs < 0 ||
    observation.firstTextMs > observation.requestMs ||
    observation.outputTokens <= 0 ||
    observation.textCharacters <= 0
  )
    throw new Error("Missing/invalid timing or output usage");
}

// Paired bootstrap on median(off/on). Exploratory only for a small, single-prompt sample.
export function pairedSpeedup(samples: Sample[], config: Configuration) {
  const selected = samples.filter(
    (s) => s.phase === "measured" && s.model === config.model && s.thinking === config.thinking,
  );
  const off = selected.filter((s) => s.mode === "off");
  const ratios = off.map((sample) => {
    const on = selected.find((s) => s.mode === "on" && s.iteration === sample.iteration);
    if (!on) throw new Error("Incomplete measured pair");
    return sample.observation.requestMs / on.observation.requestMs;
  });
  if (selected.length !== ratios.length * 2) throw new Error("Unbalanced measured pairs");
  let seed = 42;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const bootstraps = Array.from({ length: 5000 }, () =>
    median(ratios.map(() => ratios[Math.floor(random() * ratios.length)])),
  );
  return { medianRatio: median(ratios), lower95: percentile(bootstraps, 2.5), upper95: percentile(bootstraps, 97.5) };
}
