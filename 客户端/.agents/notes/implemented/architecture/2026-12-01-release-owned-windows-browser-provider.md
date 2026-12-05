# Agent Note: Release-owned Windows browser provider

Status: implemented

English | [中文](2026-12-01-release-owned-windows-browser-provider.zh.md)

## Problem

The standalone blue-framed browser is controlled by an external computer-use plugin, not the sidebar Browser tab. A desktop UI Automation process can exit while the browser page route remains usable. Treating the shared discovery call as an indivisible desktop operation hides available browser tabs and leaves callers unable to distinguish an unavailable desktop from an unavailable browser.

## Decision

Windows Desktop releases carry the MIT production payload of `dsh-computer-use-win` as a release-owned optional bundle. The runtime descriptor inventories its files and version, and the bundle uses a relative adapter entry so a profile-installed old copy cannot redirect that entry. Runtime preparation follows the selected target platform. Profile selection, user overrides and permission settings remain user-owned; staging does not enable the bundle. A bare-name plugin entry inserted by the user patch can still select the profile-installed copy.

The provider contains desktop-process failures in health and window discovery while returning an explicit failed desktop result alongside independent browser information. It does not convert partial availability into overall health, swallow cancellation or permission refusal, or replay an uncertain input action. Page operations retain their existing route and sensitive-value redaction.

## Alternatives considered

**Patch the current installation.** Editing a profile's installed package fixes only that machine and is overwritten by package operations. It does not deliver a reproducible client repair.

**Add browser-specific recovery to the generic MCP bridge.** The bridge does not own desktop or browser availability. Provider-local handling avoids coupling all MCP tools to one external package.

**Change ACP or the sidebar Browser.** Neither route owns the reproduced calls. Expanding their tool or image forwarding would introduce unrelated behavior without repairing the identified failure.

## Consequences

The client owns review and refresh of the vendored production payload and retains its original license and third-party notices. The correction follows the Desktop release rather than a live profile mutation. It does not establish that every password-input failure or observation delay has the same cause; real-page input failures still require same-target evidence.

Verification covers partial discovery, cancellation and refusal propagation, target-specific staging, adapter resolution beside an older profile package, unchanged profile settings, and runtime file integrity after relocation.
