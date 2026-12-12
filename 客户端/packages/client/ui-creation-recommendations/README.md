---
description: "Validate Creator output before it can become an installed plugin."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-creation-recommendations

English | [中文](README.zh.md)

## Use this package

The browser contributes explicit Create, Undo, and Restore controls to admitted `create_personalized_page` cards. An admitted `create` action starts one managed external Creator with the configured `provider` (default: `spawn`), requiring one-shot execution. It sends `agentPreset` (default: `cordis`) only when that provider supports independent preset selection; an SDK provider uses its own configured profile. The Host reserves its package name and a retained directory under the profile. Proposals do not run code. Installation uses Plugin Manager only after output validation, and `installed` requires both its change result and an installed, enabled profile bundle readback. Undo removes the real dependency; Restore revalidates and installs the retained directory without another Creator request. Activation may still require restart.

The validator requires the reserved package identity, built JavaScript exports, a plain insert-only patch with uniquely named rows belonging to that package, and contained portable links. A client declaration also requires a built client export. Validation does not load or execute the package.

The [Web Client architecture](../../../docs/subsystems/web-client.md) owns plugin and slot composition.

## Model Experience

Displaying proposals and validating output start no model request and add no tools or prompt sections to the parent Session. Explicit creation delegates a separate task whose model and token cost belong to the configured Creator. Its prompt contains the proposal, chosen location, and reserved output identity. Undo and Restore make no model request.

## Known Limitations and Deferred Work

This package does not supply a Creator provider. The shipped in-process `spawn` provider is continuable and cannot satisfy this consumer’s one-shot requirement; configure a compatible external provider explicitly. Unsupported capabilities fail the action without changing providers. Output validation is not a security sandbox: installing generated code is a trusted-owner action. Retained directories are required for Restore and are not automatically deleted. In-flight work is process-local; an interrupted generation is not automatically resumed.
