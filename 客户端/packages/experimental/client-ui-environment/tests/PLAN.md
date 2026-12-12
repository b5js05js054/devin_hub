# Environment selection UI implementation plan

This slice belongs only to `packages/experimental/client-ui-environment`. The Lead runs its business RED, generated faces and subsequent executable checks centrally. The implementation must not be excluded from artifacts or replaced with an empty Host plugin.

## Existing owners

The current environment registry lists `{ id, label, kind }` metadata and opens a registered provider lazily. `toolEnvironments.selectionOf(Session)` reads the selection projection; `toolEnvironments.set(Agent, { host, cwd }, signal)` validates the directory, serializes mutations, and appends its existing plugin record. The UI must use those current methods, not the upstream handle-based API or its older Session setter.

## Minimal implementation

- Host: one `environmentOption` TypertRemoteService with owner-only `list`, `current(sessionId)` and `setSelection(sessionId, selection, signal)`. Current and selection name the exact Session resource, resolve only an already-live ordinary Agent, and never start a cold Session. Metadata and current reads never open a provider. Selection passes cancellation to the existing setter and returns its canonical result. No new Session record, provider, login, SSH command, or sandbox override.
- Client: one optional entry in the existing typed `conversation.session.header.utilities` slot, registered with `slots.inject`. A stable component receives data/callbacks through derived props and permissions through the existing access sources. Opening reads hosts/current in parallel; editing only changes local draft state; an explicit confirmation sends the draft. Existing `toolEnvironment` projection remains authoritative. Pending, empty, failed and denied states are visible; a failed request preserves the previous selection and offers a deliberate reload, not an automatic retry of an unknown mutation.
- UI: existing Modal, Menu/Button/Input and semantic theme tokens, typed English/Chinese dictionaries, keyboard-navigable host choices and a named cwd input. The Host label and full directory remain readable without widening the header. Plugin unload removes the slot and generated Remote; pending callbacks cannot publish after withdrawal.
- Build: solution-only root with Host and Client leaves, real index/startup Host entries, browser entry, and shared tsdown preset with `hostPhase: true`. The Lead owns root references, aliases, Typert-generated faces, metadata, lockfile, installation and all generation. No default-profile activation is added.

## Initial business RED and acceptance

`loader.host.spec.ts` boots the existing registry, real Agent loop, current selection projection, filesystem, JSONL writer, access policy and Gateway through a test-owned cordis.yml. When the feature module is absent only that module is not mounted; enabled base fibers must be ACTIVE. The missing environmentOption service and Gateway capability are the business RED, not an import error. The same cases then require canonical selection, one durable record, no provider opening for reads, failure preserving prior state, concrete owner-only refusal even under a granted Guest role, exact resources and fiber withdrawal.

`header-loader.client.spec.tsx` boots the real Renderer, locale runtime, Client Gateway and permission state, with a test-owned typed header declaration bound to the exact Host Agent. The absent accessible selector is the initial Client RED after the header is rendered. The same case then chooses a host and cwd, checks that editing commits nothing, confirms through the real Gateway, checks the Host projection and record, and unloads the exact Client fiber. The local Connection carrier does not perform network login or SSH.

## Lead commands pending

1. Run the two package specs with one worker; inspect failures before authorizing production.
2. After implementation and generated faces exist, rerun these specs plus focused component failure/permission/lifecycle cases.
3. Compile both leaves, lint owned files, validate Client locale ownership and dependency policy, and record/check the README language pair.
4. Run current build:artifacts followed by build:check, then a built Client/browser smoke at narrow and wide viewports.

A syntax parse or diff whitespace check alone is not a typecheck or a passing runtime test. No command result is claimed by this plan.
