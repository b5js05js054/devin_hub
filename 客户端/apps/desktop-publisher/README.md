---
description: "Verify retained BaiLan Desktop releases and publish them through an optional dsh profile without installing Electron build dependencies."
kind: package-library
---

# Desktop publisher

English | [中文](README.zh.md)

## Summary

This private workspace owns retained-release validation, explicit publication approval, channel exclusion, durable journals and the COS transport independently of Desktop building. It preserves BaiLan artifact names, rc7 semantic versions, existing nightly/latest feeds and the installed publisher identity. It never signs, installs updates or changes accounts.

## Use this package

Create an optional `desktop-publisher` profile with `@deepseek-ai/dsh-desktop-publisher` in `dsh.profile.bundles` and as an installed profile dependency. Launch only through `dsh --profile desktop-publisher`; the package declares no executable. Existing Desktop build and signing scripts remain in [Desktop](../desktop/README.md).

Configure the bundle's `desktop-publisher` row with `local.configRoot`, `local.releasesRoot`, `local.repository`, `local.runnerName` and `local.actor`. Both roots must be absolute machine-owned paths. The retained manifest must match the selected repository and original runner. `local.tagTokenFile` names an explicitly provisioned GitHub App installation token for production; it is not read during a check. Without local configuration, a composed provider must register `desktopPublisherBackend`; missing or duplicate providers fail rather than silently selecting a destination.

The request is a JSON file containing `runId` and `attempt`, both positive decimal strings. These commands describe operator actions; automated acceptance uses fake external providers and temporary files only:

```sh
dsh --profile desktop-publisher --check --request /absolute/request.json
dsh --profile desktop-publisher --publish --request /absolute/request.json --approval <checked-digest>
```

A check rehashes every retained file, validates the completed build record and destination, rejects unsigned or unnotarized packages, and verifies the platform signature. It returns a credential-free SHA-256 approval and the original semantic version. It performs no COS or GitHub request and does not open upload credentials. The public deployment file remains `configRoot/publishing/test.json` or `production.json`; its referenced credential file is opened only during explicit publication.

Publication repeats local preparation and compares the exact approval before and after acquiring the existing destination lock. It records intent before each remote write, reconciles binary bytes before feed bytes, verifies every result and never blindly retries an ambiguous write. Production requires the clean packaged commit and explicit tag token; an existing tag is never moved. Tag failure remains `published-tag-pending`, not complete. Unknown outcomes require operator inspection of retained journals before another invocation.

## Implementation

The Cordis service, command consumer and local backend are configured through one bundle. No runtime import reaches the Electron application or its implementation. The external verifier and transport are replaceable in offline tests; retained file hashing, source matching and approval checks remain real. The [Windows signing guide](../desktop/windows-signing/README.md) owns signing credentials and hardware policy; this package verifies existing signatures only.

## Model Experience

The profile starts no model, Session, tool registry or account provider. It has no prompt, token or KV Cache effects. Output is credential-free JSON on stdout and classified failures on stderr; local journals stay outside disposable checkouts.

## Known Limitations and Deferred Work

- The profile is opt-in and does not change existing build or publication workflows automatically. Old Desktop publication scripts remain available until their caller wiring is migrated.
- Offline fake-provider and filesystem tests do not establish real COS permissions, hardware trust, notarization, installation or production readiness. Windows and macOS release operators qualify these separately.
- Source tests cover the dsh profile; emitted artifact and filtered-install acceptance require the repository build and dependency window.
