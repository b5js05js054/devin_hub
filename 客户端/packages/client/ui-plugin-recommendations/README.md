---
description: "Explicit activation of a Host-listed official bundle."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-plugin-recommendations

English | [中文](README.zh.md)

## Use this package

The Host registers the `enable_official_plugin` action kind, and its browser half supplies an explicit Enable plugin control. Displaying a card changes nothing. On click, the executor reads the current catalog and installs only the exact target offered by the Host. Installed bundles are enabled through the existing manager. Failed and unconfirmed operations remain distinct from successful activation; a restart-required receipt is displayed separately.

The [Web Client architecture](../../../docs/subsystems/web-client.md) owns plugin and slot composition.

## Model Experience

Reading or validating these records starts no model request, adds no tools or prompt sections, and changes no Session KV Cache. Additional model work requires an explicit user action and remains owned by its executor.

## Known Limitations and Deferred Work

The owning composition must mount Action Cards and Plugin Manager. Profile mutations are owner-only even when another caller can access the Session. This package offers no automatic activation, arbitrary installation spec, or rollback of a previously enabled bundle.
