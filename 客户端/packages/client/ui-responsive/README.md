---
description: "Page media queries and mobile-device facts for Client Slot components."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-responsive

English | [中文](README.zh.md)

## Summary

Publishes `useMediaQuery(query)` and `useMobile()` to every Slot scope through `slots.provideRoot`. It is a Cordis service plugin, not a stylesheet or a separate React subscription layer.

## Use this package

Mount the package in a Client composition providing `slots`. Consumers import its Client declarations type-only and inject `uiResponsive`; Cordis then starts them only while the responsive props are available. No configuration fields or Host services exist.

```yaml
- name: '@deepseek-ai/dsh-client-ui-responsive'
```

`useMediaQuery` answers the page window's CSS media query and updates the component when it changes. Use it for rendered structure or behavior; purely visual changes stay in CSS. One `MediaQueryList` is shared for each query in the service instance. React unsubscription removes listeners, and disposing the provider withdraws its standard props.

`useMobile()` is fixed for the service lifetime and recognizes Android and iOS phones/tablets, including desktop-mode iPads reporting `MacIntel` and multiple touch points. Viewport width is not device identity; a narrow desktop remains a desktop.

## Model Experience

None. This browser-only service contributes no tool, prompt, model request, token consumption, or durable Session event.

#### KV Cache effect

None; it never constructs model input.

## Known Limitations and Deferred Work

- Media-query answers refer to the page window, not an individual panel; use CSS container queries for panel styling.
- User-agent recognition is limited to the named platforms. It does not infer device identity from width or coarse pointers.
- The browser must supply `matchMedia` and modern `MediaQueryList` change events; non-browser harnesses must supply their environment explicitly.

## Further Exploration

See the [Web Client architecture](../../../docs/subsystems/web-client.md) and [Slot sources](../ui-slots/README.md).
