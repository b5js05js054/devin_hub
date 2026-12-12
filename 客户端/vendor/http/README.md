# @deepseek-ai/cordis-plugin-http

English | [中文](README.zh.md)

Pinned callable HTTP service for the IM dependency closure. The default export is `Http`; mount it through Cordis Loader to provide `ctx.http`. Its fixed vendor package version, public request API, multipart adoption, and MIT license remain intact.

## API and ownership

Service configuration, scoped intercepts, and per-request options apply in that order. Later header objects replace earlier objects rather than combining credentials. The service supports HTTP(S), WebSocket, `file:`, `data:`, and the IM core contribution for `satori:` routes; it does not make requests on import. Mounting an adapter can begin its explicitly configured traffic. The original source is Cordis tag `v4.0.0-rc.13`, commit `bc9fae7a92de7f74417e54eaf3decdecf71f937a`; rc7 compatibility differences belong to the root vendor log.

## Fixed source

The [root vendor manifest](../README.md) owns the source pin and local-modification log. [The retained upstream README](UPSTREAM.md) preserves the supplied documentation; [IM source fingerprints](../im/source-fingerprints.json) identify exact input bytes and [Lead wiring data](../im/lead-wiring.json) records root dependency registration. No existing vendor source is replaced.
