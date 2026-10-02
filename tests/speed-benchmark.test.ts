import { describe, expect, it } from "vitest";
import {
  MATRIX,
  median,
  modeOrder,
  type Observation,
  pairedSpeedup,
  percentile,
  type Sample,
  schedule,
  validateObservation,
  validateResume,
} from "../scripts/benchmark/core.ts";

function observation(mode: "off" | "on" = "on"): Observation {
  return {
    requests: [
      {
        model: "gpt-6-astra",
        provider: "openai-codex",
        serviceTier: mode === "on" ? "priority" : null,
        thinking: "high",
      },
    ],
    requestMs: 2000,
    firstDeltaMs: 100,
    firstTextMs: 1000,
    textSpanMs: 900,
    textCharacters: 500,
    inputTokens: 50,
    outputTokens: 200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    model: "gpt-6-astra",
    provider: "openai-codex",
    stopReason: "stop",
  };
}

describe("benchmark statistics and scheduling", () => {
  it("computes even and odd medians without mutating samples", () => {
    const values = [10, 1, 4, 2];
    expect(median(values)).toBe(3);
    expect(median([8, 1, 3])).toBe(3);
    expect(values).toEqual([10, 1, 4, 2]);
    expect(percentile(values, 95)).toBe(10);
    expect(() => median([])).toThrow();
  });
  it("balances pair order across 10 rounds for each configuration", () => {
    MATRIX.forEach((_, index) => {
      const orders = Array.from({ length: 10 }, (_, round) => modeOrder(round, index));
      expect(orders.filter((order) => order[0] === "on")).toHaveLength(5);
      orders.forEach((order) => {
        expect([...order].sort()).toEqual(["off", "on"]);
      });
    });
  });
  it("resumes only a valid schedule prefix, including half-finished pairs", () => {
    const runs = schedule([MATRIX[0]], 1, 2);
    const samples = runs.slice(0, 3).map((run) => ({ ...run, wallMs: 2500, observation: observation(run.mode) }));
    expect(runs).toHaveLength(6);
    expect(() => validateResume(samples, runs)).not.toThrow();
    expect(runs.slice(samples.length)[0]).toMatchObject({ phase: "measured", iteration: 1, mode: "on" });
    expect(() => validateResume([...samples].reverse(), runs)).toThrow("schedule");
    expect(() => validateResume([...samples, samples[0]], runs)).toThrow("schedule");
  });

  it("uses matched measured pairs and excludes warmups", () => {
    const samples: Sample[] = ["warmup", "measured"].flatMap((phase) =>
      ["off", "on"].map((mode) => ({
        ...MATRIX[0],
        phase: phase as Sample["phase"],
        mode: mode as Sample["mode"],
        iteration: 1,
        wallMs: 2500,
        observation: { ...observation(), requestMs: phase === "warmup" ? 99999 : mode === "off" ? 4000 : 2000 },
      })),
    );
    expect(pairedSpeedup(samples, MATRIX[0])).toEqual({ medianRatio: 2, lower95: 2, upper95: 2 });
    expect(() => pairedSpeedup(samples.slice(0, -1), MATRIX[0])).toThrow("Incomplete");
  });
});

describe("benchmark request validation", () => {
  it.each(["on", "off"] as const)("accepts verified %s requests", (mode) => {
    expect(() => validateObservation(observation(mode), MATRIX[0], mode)).not.toThrow();
  });
  it("rejects missing telemetry, wrong tiers, reasoning, model, retries, and errors", () => {
    const base = observation();
    const invalid: Observation[] = [
      { ...base, requests: [] },
      { ...base, requests: [...base.requests, ...base.requests] },
      { ...base, requests: [{ ...base.requests[0], serviceTier: null }] },
      { ...base, requests: [{ ...base.requests[0], thinking: "low" }] },
      { ...base, requests: [{ ...base.requests[0], model: "gpt-6.1-sol" }] },
      { ...base, provider: "openai" },
      { ...base, stopReason: "error" },
      { ...base, stopReason: "length" },
      { ...base, firstTextMs: null },
      { ...base, requestMs: 0 },
      { ...base, outputTokens: 0 },
    ];
    invalid.forEach((value) => {
      expect(() => validateObservation(value, MATRIX[0], "on")).toThrow();
    });
  });
});
