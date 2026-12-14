# Changelog

All notable changes to this project are recorded here.

This project uses semver. Alpha releases use prerelease versions such as `0.1.0-alpha.0`.

## [Unreleased]

### Added

- Added Fast-mode support for `gpt-6.2-astra` and `gpt-6.3-astra`, including migration of the previous seven-model default allowlist.
- Added Fast-mode support for `gpt-5.6`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna`, and `gpt-6.1-sol` on the built-in `openai-codex` provider.
- Added regression tests for model gating, status, payload mutation, and service-tier clearing across all supported models.
- Expanded the real-response benchmark with a four-configuration Astra/Sol matrix, explicit reasoning levels, balanced on/off pairs, sanitized request verification, streaming latency metrics, token usage, saved answers, and paired speedup reports.
- Added offline benchmark statistics/validation tests and fake-CLI integration tests; benchmark artifacts are ignored by Git.

### Fixed

- Automatically expand the old saved default model allowlist on load while preserving custom allowlists and other settings.

### Documentation

- Recorded successful live CLI smoke tests for GPT-6.2 Astra and GPT-6.3 Astra with Fast on and off on 2026-12-14, including outgoing tiers, timings, reproduction commands, and validation limits.
- Updated README and validation examples to GPT-6.3 Astra and documented the passing 51-test automated suite.

## [0.1.0-alpha.2] - 2026-06-01

### Packaging

- Switched the npm package name to `@mustafamohsen/pi-fast` for scoped publishing.

## [0.1.0-alpha.1] - 2026-06-01

### Fixed

- Changed the footer status from `fast fast:off` to `○ fast:off`.
- Kept the enabled footer status as `⚡ fast:on`.

### Packaging

- Prepared npm metadata for public publishing.
- Added an MIT license.

## [0.1.0-alpha.0] - 2026-06-01

First alpha release.

### Added

- Added a Pi package extension that registers `/fast on`, `/fast off`, and `/fast status`.
- Added guarded payload mutation for Pi's built-in `openai-codex` provider.
- Added an allowlist for Fast-capable Codex models: `gpt-5.4` and `gpt-5.5`.
- Added persistent config at `~/.pi/agent/fast-mode.json`.
- Added unit tests for command parsing, config normalization, provider and model gating, payload mutation, disabled behavior, explicit service-tier clearing, and status formatting.
- Added validation docs and release notes.
- Added Biome linting, formatting, and import organization rules.

### Notes

- OpenAI's user-facing Codex config uses `service_tier = "fast"`; the current Codex request tier for that mode is `priority`, so the extension sends `service_tier: "priority"` by default.
- API-key Fast-credit support is not claimed. OpenAI documents Fast mode credits for Codex when signed in with ChatGPT.

[Unreleased]: https://github.com/mustafamohsen/pi-fast/compare/v0.1.0-alpha.2...HEAD
[0.1.0-alpha.2]: https://github.com/mustafamohsen/pi-fast/compare/v0.1.0-alpha.1...v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/mustafamohsen/pi-fast/compare/v0.1.0-alpha.0...v0.1.0-alpha.1
[0.1.0-alpha.0]: https://github.com/mustafamohsen/pi-fast/releases/tag/v0.1.0-alpha.0
