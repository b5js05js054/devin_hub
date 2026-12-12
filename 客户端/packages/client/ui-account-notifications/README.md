---
description: "Account-owned notification lifecycle without relay credentials."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-account-notifications

English | [中文](README.zh.md)

## Use this package

The browser follows the existing authenticated `remote.account.watch` stream and reads notifications through its generated `getNotifications`, `getNotificationContent`, and `reportNotificationEvent` methods. The account provider owns credentials and the Harness API origin; no relay account or credential is created. A stored grant starts an immediate read. The server supplies the next polling delay; `notificationPollIntervalMs` is the public volatile initial/retry delay before a successful batch supplies one (default: 600,000 ms). Without the generated account namespace, the browser shows an unavailable status and sends no account request.

The [Web Client architecture](../../../docs/subsystems/web-client.md) owns plugin and slot composition.

## Model Experience

Reading or validating these records starts no model request, adds no tools or prompt sections, and changes no Session KV Cache. Additional model work requires an explicit user action and remains owned by its executor.

## Known Limitations and Deferred Work

Only the foreground card is displayed and interactive. It reports `displayed` after an intersecting, document-visible painted frame, once per retained card; a business action reports `cta_clicked` and opens Account settings without closing it. Explicit closing reports only `dismissed`. Event acceptance never implies consumption; failed reports are not retried automatically. A shown card omitted by a later list remains until dismissal or its display deadline. Locale changes refresh content without consuming or reordering cards. Read failures retain cards and expose Retry. Sign-out, account-stream replacement, and plugin disposal discard pending replies and clear notices without a dismissal report. The parent composition must declare `settings.launcher.notifications` and supply the Account navigation callback. Without IntersectionObserver, cards remain usable but do not claim a displayed frame.
