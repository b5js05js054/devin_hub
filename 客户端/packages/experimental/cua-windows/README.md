---
description: "Optional Windows C# provider for the current CUA object API."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-cua-windows

English | [中文](README.zh.md)

## Summary

This opt-in provider supplies Windows application discovery, permission status, UI Automation observations, window screenshots and input through the shared [CUA executor](../cua/README.md). It does not replace the bundled Desktop Windows plugin or its tools.

## Use this package

Mount this provider only in an explicitly selected composition. The [CUA bundle](../cua-bundle/README.md) leaves both native providers disabled; enable only the provider for the intended platform. `helperPath` is an absolute executable override. The package-owned C# helper is private process infrastructure, not a separate Node application launcher. Payload lookup requires `native/bin/win-<arch>/dsh-cua-windows.exe` or an explicit override; it never starts a compiler or installs an SDK. Compile the private sources separately with an already installed compatible .NET SDK and pinned NuGet dependencies, placing the complete publish output beside that executable. Missing payloads fail with `NATIVE_PAYLOAD_MISSING`. `pollIntervalMs` controls native readiness polling.

Each Agent owns one helper connection and its selected applications, snapshots and window objects. Application consent is enforced before observation or input. Native permission denial, cancellation and uncertain outcomes stop the current operation without replay or a fallback input route. Read fresh state before deciding whether any input is appropriate.

## Model Experience

### Native application operations

#### What the model sees

The provider registers the shared `cua` tool and Windows operating instructions. Actions report dispatch, not application success; fresh observations verify effects.

#### Token effect

Accessibility text and admitted screenshots add input. Retained application objects do not add prompt text by themselves.

#### KV Cache effect

Calls append results. Enabling this provider changes the tools and instruction prefix.

## Known Limitations and Deferred Work

- The current CUA API uses numeric process and window identifiers. Windows-specific adaptation remains private; modern upstream application identifiers are not a new public API here. Native window enumeration currently invalidates every snapshot for that application, so reading another window requires refreshing the previous window before reusing its element indices.
- Clipboard paste leaves the requested clipboard data available after dispatch; it does not restore the previous clipboard. Windows text and paste require the authorized window to be foreground, and never activate it implicitly.
- A real Windows desktop, application privilege levels, clipboard behavior, rendering and input delivery require device validation. Process fixtures replace hardware only; they do not establish device support. No user window or desktop is operated during those tests.
- The current environment has no detected `dotnet` SDK. C# compilation, signed binary distribution, external MCP clients and the Windows/macOS/Linux platform matrix are unverified. No system SDK is installed by this package's tests.
