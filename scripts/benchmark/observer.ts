import { performance } from "node:perf_hooks";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Observation, type RequestObservation, TELEMETRY_PREFIX } from "./core.ts";

// Explicitly loaded AFTER fast-mode.ts. Never emit headers, credentials, prompts, or reasoning text.
export default function benchmarkObserver(pi: ExtensionAPI): void {
  const requests: RequestObservation[] = [];
  let started = 0;
  let firstDelta: number | null = null;
  let firstText: number | null = null;
  let lastText: number | null = null;
  let characters = 0;
  pi.on("before_provider_request", (event, ctx) => {
    const payload = event.payload as { model?: string; service_tier?: unknown; reasoning?: { effort?: unknown } };
    requests.push({
      model: payload.model,
      provider: ctx.model?.provider,
      serviceTier: payload.service_tier,
      thinking: payload.reasoning?.effort,
    });
    started = performance.now();
    firstDelta = firstText = lastText = null;
    characters = 0;
  });
  pi.on("message_update", (event) => {
    const delta = event.assistantMessageEvent;
    if ((delta.type === "thinking_delta" || delta.type === "text_delta") && delta.delta.length > 0) {
      const now = performance.now();
      firstDelta ??= now;
      if (delta.type === "text_delta") {
        firstText ??= now;
        lastText = now;
        characters += delta.delta.length;
      }
    }
  });
  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    const message = event.message;
    const observation: Observation = {
      requests: [...requests],
      requestMs: performance.now() - started,
      firstDeltaMs: firstDelta === null ? null : firstDelta - started,
      firstTextMs: firstText === null ? null : firstText - started,
      textSpanMs: firstText === null || lastText === null ? null : lastText - firstText,
      textCharacters: characters,
      inputTokens: message.usage.input,
      outputTokens: message.usage.output,
      cacheReadTokens: message.usage.cacheRead,
      cacheWriteTokens: message.usage.cacheWrite,
      model: message.model,
      provider: message.provider,
      stopReason: message.stopReason,
    };
    console.error(`${TELEMETRY_PREFIX}${JSON.stringify(observation)}`);
  });
}
