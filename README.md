# pi-fast

`pi-fast` adds a small `/fast` command to Pi for OpenAI Codex models.

```text
/fast on
/fast off
/fast status
```

This is alpha software. Live CLI smoke tests passed for GPT-6.2 Astra and GPT-6.3 Astra on 2026-12-14 with Fast on and off; see [validation results](docs/validation.md#astra-live-smoke-results-2026-12-14). OpenAI's Codex service-tier catalog can change, so the extension keeps the request tier configurable.

## What it does

OpenAI's Codex docs describe Fast mode as a service tier, not a reasoning setting. This extension follows that model.

When Fast mode is on and the selected model is supported, the extension adds a service-tier field to Pi's outgoing Codex provider payload. It does not change Pi's thinking level.

Current model allowlist:

- `openai-codex/gpt-5.4`
- `openai-codex/gpt-5.5`
- `openai-codex/gpt-5.6`
- `openai-codex/gpt-6-astra`
- `openai-codex/gpt-6-sol`
- `openai-codex/gpt-6-luna`
- `openai-codex/gpt-6.1-sol`
- `openai-codex/gpt-6.2-astra`
- `openai-codex/gpt-6.3-astra`

GPT-6.2 Astra and GPT-6.3 Astra Fast support is documented in OpenAI's [Fast pricing table](https://developers.openai.com/codex/pricing#speed-multipliers).

Newer entries follow OpenAI's [Speed](https://developers.openai.com/codex/speed) and [Models](https://developers.openai.com/codex/models) docs. Availability depends on your plan, client, workspace settings, and rollout. The extension does not add models to Pi's catalog or grant access; run `pi update --models` if your catalog is out of date. Existing GPT-5.4/GPT-5.5 entries remain for compatibility, not as a guarantee of continued availability. Ultrafast is a separate mode and is not enabled by this extension.

Saved configs containing exactly either previous default allowlist (the original two-model list or the seven-model list through `gpt-6.1-sol`) automatically use the expanded defaults on load. Custom `supportedModels` lists, including empty lists, are preserved; add new IDs to those lists manually.

The extension only applies to Pi's built-in `openai-codex` provider. It will not silently enable Fast mode for custom OpenAI-compatible providers or normal OpenAI API-key usage.

## Install

From npm:

```bash
pi install npm:@mustafamohsen/pi-fast
```

From this repository:

```bash
pi install -l ./
```

Or try it for one session:

```bash
pi -e ./extensions/fast-mode.ts
```

Restart Pi or run `/reload`, then use:

```text
/fast status
/fast on
/fast off
```

For one-off CLI runs without changing `~/.pi/agent/fast-mode.json`, use the extension flags:

```bash
pi -e ./extensions/fast-mode.ts --model openai-codex/gpt-6.3-astra --fast on -p "say ok"
pi -e ./extensions/fast-mode.ts --model openai-codex/gpt-6.3-astra --fast off -p "say ok"
```

Diagnostics are available with `--fast-verbose 0|1|2|3`:

- `0`: silent
- `1`: config source / CLI override
- `2`: provider-request decision, including model, changed, and reason
- `3`: sanitized payload fields only: `model`, `service_tier`, and `stream`

## Behavior

`--fast on` and `--fast off` are ephemeral process-level overrides. They do not write `~/.pi/agent/fast-mode.json`.

`/fast on` saves the setting in `~/.pi/agent/fast-mode.json`.

`/fast off` saves Fast mode as off. It also sends an explicit service-tier clear for supported Codex models, which avoids sticky Fast state in Codex app-server sessions.

A fresh install does not touch disabled Codex requests until you run `/fast off` or `/fast on`.

`/fast status` reports the saved setting and whether it applies to the current model.

## About `fast` vs `priority`

OpenAI's Codex config uses the user-facing value:

```toml
service_tier = "fast"

[features]
fast_mode = true
```

The current Codex catalog/request tier for that Fast mode is `priority`. For Pi's provider payload, this extension defaults to:

```json
{ "service_tier": "priority" }
```

If OpenAI changes the catalog value later, update `requestServiceTier` in `~/.pi/agent/fast-mode.json` or ship a new package version.

## Limits

OpenAI documents Fast mode credits for Codex when you are signed in with ChatGPT. API-key usage follows standard API pricing, so this extension does not claim API-key Fast-credit support.

Because the extension mutates the final provider payload, Pi's displayed cost may not include Fast-tier multipliers if the upstream response reports the tier as `default`. The request behavior is the important part; verify billing separately if you rely on cost display.

## Development

```bash
bun install
bun run check
bun run pack:dry-run
```

To benchmark real model-response latency with Fast mode off vs on:

```bash
# Astra/high and Sol 6.1/low, medium, high: 88 requests including warmups
bun run benchmark:e2e -- --matrix --iterations 10 --warmups 1

# A single model/reasoning combination
bun run benchmark:e2e -- --model openai-codex/gpt-6.1-sol --thinking medium --iterations 10
```

These runs consume subscription usage, including Fast-tier multipliers. The benchmark uses a fixed coding prompt, fresh tool-free sessions, and alternating on/off order; it does not change your saved Fast setting. It verifies the outgoing model, reasoning effort, and service tier before accepting a sample.

Results go to a new ignored `benchmark-results/<timestamp>/` directory: `report.md`, `manifest.json`, `samples.jsonl`, and individual answers/observations. Use `--output-dir` to choose a different new directory, `--prompt` to change the task, and `--timeout-ms` to change the per-request timeout (default 180000). A failed or invalid run stops the benchmark and retains partial artifacts; it does not spend usage on automatic replacement samples. Pi itself may retry a provider error, but such samples are excluded.

To explicitly resume an interrupted run, repeat its original arguments with `--resume --output-dir <existing-directory>`. The runner verifies the saved configuration, Pi version, and sample order, skips completed samples, and preserves failed attempts separately. Replacement attempts consume additional usage.

The report separates request latency, time to first visible text, and whole-process latency, and includes output usage and paired speedup intervals. Effective output tokens/sec includes reasoning and waiting time, so it is **not** pure decoding speed. One prompt and ten pairs are exploratory; output lengths, caching, and service load can affect results. Answers are saved for inspection, not executed or quality-scored. Outgoing tier verification does not prove backend tier acceptance or billing.

This repo uses Biome for linting, formatting, and import organization:

```bash
bun run format
bun run lint
bun run biome:check
```

Useful docs:

- `docs/execution-plan.md`
- `docs/validation.md`
- `docs/git-workflow.md`

## CI and releases

GitHub Actions runs `bun run check` and `bun run pack:dry-run` on pushes to `main` and pull requests.

Pushing an alpha tag like `v0.1.0-alpha.2` builds a package tarball and attaches it to a GitHub prerelease. The workflow checks that the tag matches `package.json`.

The package is prepared for npm publishing with public access and the `alpha` dist-tag while it is a prerelease. Run `bun run publish:dry-run` before publishing. The manual `Publish npm` GitHub Actions workflow is configured for npm trusted publishing; npm generates provenance automatically for public packages published that way.

## Versioning

This project uses semver prereleases while the extension is alpha. Alpha releases use tags like `v0.1.0-alpha.2`.

See `CHANGELOG.md` for release notes.
