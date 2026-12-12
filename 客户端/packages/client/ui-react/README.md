---
description: "One React 18, React DOM and TanStack Virtual identity shared by the existing Web platform and Loader plugins."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-react

English | [中文](README.zh.md)

## Summary

This package owns the five React platform module references seeded by the Web shell. Its Client plugin enrolls those exact references as `ctx.uiReact`; dynamic consumers and the existing static UI libraries use the same React 18 installation. The plugin is an ordinary immediately-prefetched Loader row, not an alternative renderer or a second React runtime.

## Use this package

The Web composition includes this Client row alongside Client Modules. The static `modules` entry supplies `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client` and `@tanstack/react-virtual` to the shell's existing module table. Client bundles continue importing the official library ids; those requests remain external through the shared build preset. Business plugins do not import this owner.

The Client plugin requires `modules`, resolves each platform id from that table and exposes one page-owned `uiReact` service. Disposal withdraws the service without destroying the shell's React references. Re-enabling or replacing the row enrolls those same references, so an active renderer and later plugins never split their dispatcher identity.

## Model Experience

None; this browser infrastructure adds no tools, prompts or model tokens.

#### KV Cache effect

None; this package does not construct model requests.

## Known Limitations and Deferred Work

This is the compatibility-preserving shared provider for the existing static React 18 platform. It does not implement upstream's replaceable dynamic `provides` migration, change React versions or migrate the static UI libraries. Replacing React itself requires one coordinated shell build and a page reload; replacing this Loader row does not replace React.
