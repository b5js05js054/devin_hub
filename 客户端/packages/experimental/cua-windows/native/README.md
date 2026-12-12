---
description: "Private Windows helper adaptation for the current numeric CUA API."
kind: "package-reference"
---

# Windows CUA helper

English | [中文](README.zh.md)

## Summary

The native sources are adapted from DeepSeek Harness alpha.4's Windows helper. [upstream.json](upstream.json) records fixed source inputs and their hashes; [LICENSE.upstream](LICENSE.upstream) retains the MIT notice. The private `LegacyStdio` adapter preserves the current [CUA operation API](../../cua/README.md), not the newer upstream public API.

## Preparation and lifecycle

The helper requires Windows 10 build 19041 or later. The upstream projects target .NET Framework 4.8 with C# 14 and pinned NuGet dependencies. A compatible preinstalled .NET SDK is required to compile sources. No SDK installer is invoked. The provider launches the executable with `--legacy-stdio --config <limits>` through the managed subprocess service; this is private native infrastructure.

Each Agent owns one process. JSONL request IDs correlate one outstanding operation; cancellation names that same ID and never dispatches a replacement action. EOF cancels work, releases connection inputs and discards application and snapshot references. Host grace expiry terminates and joins the managed range. A system call that cannot stop may leave its action outcome unknown; no retry or alternate input route is automatic.

## Native behavior

Application selection resolves metadata without launching. Host consent precedes the private launch continuation. Selected processes retain executable path and start-time identity; window IDs map to helper-owned HWNDs and verify their process. UIA snapshots map disclosed numeric indices to retained native elements, scoped to the selected window. Native window enumeration currently invalidates all snapshots in the selected application; read that window again before using its indices.

Window capture uses Windows Graphics Capture and verifies size and DPI before returning PNG data. The Host attachment pipeline supplies the final screenshot dimensions and input mapping. Native UIA actions propagate failures rather than retrying with pointer input. Coordinate clicks and drags use window-directed events; hover uses the system pointer only after foreground and hit-test checks. Text and paste require the authorized window to be foreground. Clipboard paste retains the requested data after dispatch.

## Known Limitations and Deferred Work

- App-wide observation chooses the focused or sole owned window; ambiguous windows require explicit selection. Stopped selections require an absolute executable path; stopped AUMID-only applications have no current numeric process identity. Saved Windows grants are not issued.
- The environment used for adaptation has no detected `dotnet` SDK. Neither compilation nor real UIA, capture, clipboard, privilege, session-lock or device input behavior is validated. Hardware-free process fixtures do not establish these capabilities.
- Signed native distribution, external MCP client compatibility and the complete platform matrix remain unverified. Existing Desktop Windows tools are separate and unchanged.
