# @deepseek-ai/cordis-plugin-im-markdown

English | [中文](README.zh.md)

A pinned Cordis function plugin contributing the `<markdown>` renderer to the `satori` service. It preserves its original IM package version and MIT license. [The IM manifest](../README.md) owns source pins and local differences.

## Rendering and lifetime

Load the package namespace through Loader; the entry has no default export. `inject` requires `satori`, so the plugin remains pending until that service is present. The owning fiber registers its contribution through `ctx.effect`; disposing it withdraws the renderer without disposing bots. A mode's explicit handler takes precedence. Without the contribution, core renders markdown source as literal text.

`markdown(content)` builds the element. `fromMarkdown` converts GFM to typed elements; authored markup cannot create interaction controls or internal renderer directives. Intermediate append streams render settled blocks only, while final and editable states render the entire source. The package performs no account login or external requests.
