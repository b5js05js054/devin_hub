# @deepseek-ai/cordis-fetch-file

English | [中文](README.zh.md)

Pinned `file:` URL fetch implementation for the HTTP service. Its Node and browser entries, original vendor package version, and MIT license are preserved. It is a library, not an application launcher.

## API and ownership

The Node entry reads local files and determines MIME type, propagating cancellation before and during file sniffing. It translates filesystem failures to HTTP-style responses; caller cancellation rejects instead of becoming status 500. The browser entry retains its supplied behavior. Original source commit: `d8c5985df2b3b32a842bc7e04d7f6da5a5d8c0ed` from <https://github.com/cordiverse/fetch-file>.

## Fixed source

The [root vendor manifest](../README.md) owns the source pin and local-modification log. [The retained upstream README](UPSTREAM.md) preserves the supplied documentation; [IM source fingerprints](../im/source-fingerprints.json) identify exact input bytes and [Lead wiring data](../im/lead-wiring.json) records root dependency registration. No existing vendor source is replaced.
