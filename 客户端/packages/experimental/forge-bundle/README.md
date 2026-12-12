# @deepseek-ai/dsh-experimental-forge-bundle

English | [中文](README.zh.md)

## Summary

Explicitly optional composition of the [Forge registry](../forge/README.md), GitHub and GitLab providers, the [owner review panel](../client-ui-forge/README.md), and [worktree service](../worktree/README.md) with its model tool. No shipped default profile enables this bundle.

## Use this package

Add this bundle to a profile only when code-review access is wanted. Its declared `cordis.patch.yml` inserts the `optional-code-review` group with six independently patchable rows. The module entry contains no plugin apply function: the actual runtime composition is the patch, not a second hidden plugin tree. Setting the group disabled withdraws all six contributions.

The composition requires the profile's Agent, filesystem, subprocess, sandbox, policy, working-directory and tool services. Mounting performs no login, code-host read, Git command or checkout creation. The review panel loads on a GUI Client through the panel package's Client declaration; a headless profile keeps the same Host read capability without a browser.

`allowWrites` is explicitly false. GitHub and GitLab currently reject external review writes even after a separate configuration opt-in. Reads and worktree actions keep their owning service's Session permissions, bounds and cancellation; this bundle adds no credentials or permission fallback.

## Model Experience

Enabling the bundle registers `create_worktree`. Executing that tool creates a local branch and checkout and changes the calling Session's working directory; the bundle itself never executes it. The review panel adds no model messages or automatic context.

#### KV Cache effect

The worktree tool changes the available tool schema set. Registration alone adds no Session content.

## Known Limitations and Deferred Work

External CLI installation and authentication remain user-owned. Large review pagination and external review writes follow the provider limitations. The bundle never installs a CLI, signs in, posts a review, merges a request or deletes a checkout.
