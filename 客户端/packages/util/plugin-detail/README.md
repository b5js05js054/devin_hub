---
description: "Bounded plugin detail Markdown and package-local resources."
kind: "package-reference"
---

# @deepseek-ai/dsh-plugin-detail

English | [中文](README.zh.md)

## Summary

Read a local plugin's description without installing or executing it. Language selection tries the requested language, shorter prefixes, then English. The first locale `meta.detail` names the Markdown document; otherwise a case-insensitive README is selected. Leading YAML metadata is not displayed.

## Use this package

[Plugin manager](../../boot/plugin-manager/README.md) owns package selection and read limits. This library rejects malformed declared paths, missing declared documents, oversized files and unreadable sources. Local reads resolve symlinks and never return a file outside the package.

## Model Experience

None; detail reads are presentation data and add no model input.

#### KV Cache effect

No model request changes.

## Known Limitations and Deferred Work

Only local package descriptions are read. An uninstalled catalog item has no local description.
