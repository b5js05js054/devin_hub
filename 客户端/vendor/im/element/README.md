# @deepseek-ai/satori-element

English | [中文](README.zh.md)

The pinned typed IM element vocabulary, distinct from the lower-level `@deepseek-ai/cordis-element` parser. Package identity, version, and MIT licensing follow the supplied source. [The IM manifest](../README.md) owns pins and local differences.

## Content API

The default export is `h`; named exports include `Element`, `Fragment`, `normalize`, `toText`, variant helpers, and the JSX runtime. Both `./jsx-runtime` and `./jsx-dev-runtime` resolve to the same runtime entry. Plain strings are literal text, not markdown. `normalize` validates element attributes and content models; invalid content reports its path.

The package parses no GFM and opens no connection. Use the separate markdown plugin to expand `<markdown>` content, and an IM adapter to publish normalized elements.
