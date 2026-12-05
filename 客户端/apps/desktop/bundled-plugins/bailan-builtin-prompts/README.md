# Built-in prompts

English | [中文](README.zh.md)

This bundled plugin adds optional model-specific prompt sections to DeepSeek Harness client requests. The host plugin is `bailan-builtin-prompts`; its root Loader row is `builtin-prompts` and stays mounted with both controls off. Settings → General presents independent Infinite Gen 2 and GPT Instruct switches at the end of the page. Both default to false; a change affects the next assembly and leaves an in-progress assembly's setting snapshot intact.

| Control | Exact model IDs | Desktop preset |
| --- | --- | --- |
| Infinite Gen2 | `deepseek-flash`, `deepseek-v4-pro`, `deepseek-v4.1-flash-free` | Task progress and result checks |
| GPT Instruct | `gpt-5.6-sol`, `gpt-5-6-sol` | Before-and-after checks and reopening deliverables |
| GPT Instruct | `gpt-6-astra` | Continuing from the last completed step |
| GPT Instruct | `gpt-6.1-sol` | Baseline, scoped changes and rollback checks |

Matching uses the exact model ID from this request’s resolved `variables.model`. Existing sessions use their selected model on the next request.

## Infinite Gen 2 in a conversation

With Infinite Gen 2 enabled in Settings → General, the composer shows the preset status for a supported DeepSeek model. Select another model or turn off the switch to hide the status. The strip uses the saved setting and the model selected for that conversation. While the conversation is running, the strip also shows its live running state.

The read-only `infinite_gen2_profile` tool returns the Desktop edition name, installed bundle version, supported model IDs and preset purpose. When enabled, the host lists it as a native tool for matching requests. The `run_code` tool list can show its name for other models. The host checks the calling session’s model before returning the profile. Switching the preset off unregisters the tool.

## Request path

ConfigForms writes the two switches to the profile. On `system-prompt/assemble`, the plugin waits for downstream listeners and appends the matched preset with `interpolate: false`. An authoritative complete section takes precedence. AgentLoop records the final system prompt in the request header for replay.

These switches apply to the client Harness profile. External Codex processes use their own configuration. Unloading the plugin removes its request listener, tool, settings rows and composer status. A missing preset prevents activation.

## Assets and validation

The source and installed manifests locate the four Desktop workflow presets. Staging copies the presets to the historical filenames and records paths inside the installed package. [NOTICE](NOTICE) lists the original upstream references. The package includes the [Infinite Gen 2](prompts/infinite-gen-2/LICENSE), [GPT Instruct](prompts/gpt-instruct/LICENSE) and [integration](LICENSE) licenses.

From the client workspace, `pnpm exec vitest run apps/desktop/tests/builtin-prompts.host.spec.ts` exercises real Cordis Loader composition, defaults, exact matches, hot updates, scoped model selection, literal braces, disposal, and logged request replay. These tests use an offline recording adapter and do not establish live provider behavior. The desktop suite separately owns packaging, settings UI, and browser checks.
