# Vendored IM packages

English | [中文](README.zh.md)

The six IM packages are pinned to the supplied `dsh-v0.2.3-alpha.4` source snapshot, not re-versioned as DSH business packages. Each retains its MIT license and exported subpaths. The Satori-derived implementations are rewritten, not verbatim Satori copies; Telegram is snapshot-owned. [The original I1–I16 log](UPSTREAM.md) is retained byte-for-byte.

## Manifest

| Directory | npm name | Fixed manifest version | Source basis |
|---|---|---|---|
| `core/` | `@deepseek-ai/cordis-plugin-im-core` | 5.0.1-alpha.3 | Satori core |
| `element/` | `@deepseek-ai/satori-element` | 4.0.1-alpha.3 | Satori element |
| `markdown/` | `@deepseek-ai/cordis-plugin-im-markdown` | 4.0.1-alpha.3 | Satori element markdown, split plugin |
| `adapter-lark/` | `@deepseek-ai/cordis-plugin-im-adapter-lark` | 4.0.1-alpha.3 | Satori Lark rewrite |
| `adapter-qq/` | `@deepseek-ai/cordis-plugin-im-adapter-qq` | 4.0.1-alpha.3 | Satori QQ re-port |
| `adapter-telegram/` | `@deepseek-ai/cordis-plugin-im-adapter-telegram` | 4.0.1-alpha.3 | Snapshot-owned MTProto adapter |

The five Satori-derived packages retain source pin `662c3daff128b4b610ebbc393bac388679e60010` from <https://github.com/satorijs/satori>. The original table records base upstream versions; this table records actual snapshot package versions. [Exact source fingerprints](source-fingerprints.json) identify the supplied bytes; the enclosing client's Git HEAD is not an independent alpha.4 source commit.

The new dependency closure includes [Cordis element](../element/README.md), [HTTP](../http/README.md), and [file fetch](../fetch-file/README.md). Their independent source pins belong to the [root vendor manifest](../README.md). Existing vendor sources are unchanged by this import.

## Local modifications

I1–I16 remain in the retained original log. Client-only changes use the next IDs, beginning at I17, and name each modified source, compatibility reason, retirement condition, and verification. Original fingerprints remain unchanged when a local file differs.

- **I17 · Cordis rc7 root context**: `core/src/session.ts` reads `bot.ctx.root` instead of the snapshot's rc12 `bot.ctx[Context.root]`; `Context` becomes a type-only import and the `app` JSDoc names the rc7 API. No session or bot identity semantics change. Retire when the client moves to the snapshot's Core API. Verified by the real Loader's adapter activation, intake root identity and observer disposal.

- **I18 · QQ golden file URLs**: `adapter-qq/tests/mount.ts` uses `fileURLToPath` instead of `.pathname` and drive-prefix stripping, so the unchanged corpus fixtures resolve on Windows and in non-ASCII workspace paths. No golden is regenerated and no adapter source changes. Retire when the fixed source adopts portable URL decoding. Verified by the text, markdown and keyboard corpus tests.

## Sync procedure

Compare fixed sources and recorded hashes first. Preserve all existing vendor patches, publication uncertainty, and awaited intake; port relevant upstream changes into the rewritten modules rather than replacing them wholesale. Update this log and the root manifest with each source change.

[Lead wiring data](lead-wiring.json) lists workspace patterns, source aliases, Host references, exports, and direct dependencies. Core runtime and `./testing` must retain one shared module identity. Only source, offline tests and fixtures, manifests, tsconfigs, necessary bundler overrides, documentation, and licenses are copied. Generated `lib`, dependencies, and Telegram live-login/send scripts are excluded.
