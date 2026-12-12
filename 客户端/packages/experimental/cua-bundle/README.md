---
description: "Installation-supplied native CUA composition, disabled by default."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-cua-bundle

English | [中文](README.zh.md)

## Summary

The dsh installation carries this optional bundle to declare native Computer Use providers. It is not a base, Web or Desktop default and does not replace existing Windows tools. Both platform rows remain disabled until an explicit profile patch enables one.

## Use this package

Enable the bundle for a chosen profile in Plugins, then patch `cua-windows` or `cua-macos` with `disabled: false` only on the matching platform. Mounting two providers is an error. See the [Windows provider](../cua-windows/README.md) for native preparation and safety requirements, and [standalone MCP](../cua-mcp/README.md) for tools-only stdio.

## Model Experience

### Optional native composition

#### What the model sees

Nothing is added while native rows are disabled. An enabled provider supplies its own tool and guidance.

#### Token effect

The disabled composition consumes no model input. Enabled operations follow their provider's image and text rules.

#### KV Cache effect

Enabling a provider changes its profile's tool and instruction prefix.

## Known Limitations and Deferred Work

Native device validation, packaged helper distribution, external MCP client compatibility and the complete platform matrix remain unverified. Installing this bundle alone does not establish any of them.
