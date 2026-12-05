# Use a configured SSH development workspace

English | [中文](README.zh.md)

Use a dedicated dsh profile with an OpenSSH alias you already administer and an installed, digest-pinned helper. Both endpoints must support the [SSH provider](../../packages/ssh/ssh/README.md#deployment-prerequisites).

1. Create a new profile directory named `ssh-workspace` under `$DSH_HOME/profiles`. Copy the supplied [manifest](package.json) and [patch](cordis.patch.yml) there. Its empty bundle list selects the operator console. Install the matching workspace plugin in that profile from your distribution. In a built source checkout, link the profile's `node_modules/@deepseek-ai/dsh-ssh-workspace` to the built [package directory](../../packages/ssh/ssh-workspace/README.md).
2. Edit the profile's patch. Replace the example alias, directory, helper path, digest and language command with your own deployment values. Keep credentials in the existing OpenSSH setup. Each list row has its own ID. To preview a running HTTP service, enable `preview.port` for the port reserved for this workspace on the remote host.
3. Run `dsh --profile ssh-workspace --list` to inspect the choices. Then run `dsh --profile ssh-workspace` in an interactive terminal. Enter `connect notes` for the example ID. Check the prompt for the alias, verified directory and generation.
4. Use `ls`, `read index.ts` and `symbols index.ts` on a source file in your workspace. To replace its content enter `save`, followed by a JSON string such as `"hello\n"`. Enter `terminal` for a PTY and Ctrl+] to return. Enter `preview index.html` for a static file or `preview` for the configured HTTP service. Copy the printed loopback URL into a browser on the Harness machine.
5. Enter `disconnect` to close the workspace or `quit` to exit. Reconnect with the same ID to get a fresh generation. Open the file or preview again. [Operations and limitations](../../packages/ssh/ssh-workspace/README.md)

## Verify with local fixtures

From the client repository, run the workspace tests with installed dependencies. The built launcher smoke also needs the current Host artifacts. Both commands use disposable directories and loopback pages.

```sh
node node_modules/vitest/vitest.mjs run --config packages/ssh/ssh-workspace/vitest.fixture.config.mts
node --test packages/ssh/ssh-workspace/tests/profile.built.e2e.mjs
```
