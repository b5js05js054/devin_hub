---
description: "Remote access addresses, single-use QR login, private links, and owner-approved browser pairing."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-remote-connection

English | [中文](README.zh.md)

## Use this package

Compose this optional Host/Client plugin with [Connection](../connection/README.md), WebServer, and writable credentials. It authorizes full owner access; it does not replace the experimental session-limited paired-client package or BaiLan relay authentication. The advertised access address is a clean HTTP(S) application directory without a query, fragment, or embedded credentials. `publicUrl` overrides the Web application announcement; without either, the listener origin is used. Connection must trust the advertised authority, and network access still requires a reachable listener and deployment routing.

A QR invitation carries a random, single-use credential in its URL fragment. The exchange page removes that fragment from browser history before POSTing it. Status and cancellation use a separate, non-secret identifier. Regeneration replaces the previous invitation; cancellation cannot invalidate a browser session already issued by a successful redemption. Never log, persist, or copy an invitation URL into ordinary status data.

The reusable private login link uses the independent [Token provider](../../host/authentication-token/README.md), not a QR credential or the Desktop private secret. External-authentication compositions without Token have no such link. A clean access address is not a private login link; sharing the latter grants owner access until the process token changes.

Pairing applicants retain a browser-generated UUID and random private credential before creation. Creation retries preserve the request, display code, fixed expiry, and first committed decision. The eight-character code is for comparison with the owner’s display, not authentication. Owners see the connection-observed source IP, never forwarded headers or the applicant secret. Only the private applicant credential can collect an approved Remote cookie; retries until request expiry return the same cookie without renewing it. A denied, cancelled, or expired request cannot issue one.

| Configuration | Default | Meaning |
|---|---|---|
| `publicUrl` | Web application announcement or listener origin | Clean application directory |
| `cookieMaxAgeDays` | `30` | Fixed Remote browser-session lifetime in whole days |
| `ticketLifetimeMs` | `120000` | Single-use QR lifetime |
| `pollIntervalMs` | `1000` | Owner invitation-status refresh cadence |
| `pairing.requestTtlMs` | `300000` | Fixed lifetime of a request, including approved delivery retries |
| `pairing.maxRequests` | `32` | Retained requests, including terminal requests until expiry |
| `pairing.requestIntervalMs` | `1000` | Process-wide minimum creation interval |
| `pairing.pollIntervalMs` | `2000` | Minimum applicant and owner-list polling interval |
| `pairing.requestTimeoutMs` | `10000` | Complete anonymous request-body deadline |

## Browser controls

Trusted anonymous root requests receive a 401 login document without private boot data. Explicit `?login=qr` remains available to authenticated browsers. The page offers owner-approved access requests, shows only the comparison code, and retains its private request identity in memory across unknown outcomes and cancellation retries. Polling follows the Host interval; leaving the page aborts requests and clears timers. Token entry appears only when that independent provider is mounted. The anonymous page owns English and Chinese copy before Client locale services load.

The browser-only Settings entry presents the access address before QR login and appends options through its declared content and extension slots. Private login-link copy and QR creation are separate actions. Only a pending invitation displays a QR credential; cancellation, expiry, replacement, and an unknown operation outcome hide it. Remaining lifetime follows the browser’s monotonic clock.

The approval card reads pending requests through Client Resources only while mounted, at the Host’s cadence. Compare the applicant’s code and source IP before allowing or denying full owner access. An unknown decision outcome retains the row for reconciliation. Losing access removes the provider and decision notice. English, Chinese, Japanese, Spanish, French, German, Russian, and Portuguese copy are locale-owned.

## Authentication and lifetime

Remote cookies use the separate `client-remote-connection/browser-session` credential record. They are authority-bound, host-only, `Path=/`, `HttpOnly`, and `SameSite=Strict`; the receiving listener’s TLS protocol alone selects `Secure`. Plain HTTP exposes bearer credentials in transit. Deploy TLS for network use; forwarded headers do not select a trusted origin. Every anonymous exchange and authenticated API request remains behind Connection’s Host/Origin checks.

Invitation digests, applicant secrets, decisions, and retained delivery cookies are process-local and bounded. Unloading removes the Remote verifier, aborts its Peer, cancels in-flight applicant reads, and discards invitations and requests. The persisted signing key survives reloads, so an unexpired cookie can authenticate after the plugin is mounted again. Clearing that record and restarting revokes those cookies.

## Model Experience

### Browser authentication

#### What the model sees

Nothing; this package changes browser admission and owner controls, not model messages, tools, or Session records.

#### Token effect

None; browser authentication adds no model input tokens.

#### KV Cache effect

None; authentication does not alter the model-visible prefix.

## Development verification

The root Vitest `checked-host-fixtures` project prepares Host contracts and compiles the isolated [Host fixture](test-support/host/tsconfig.json) before running the real Loader tests. Client fixtures consume its emitted transport declarations and JavaScript without importing Host service types. The production build excludes this test-only output.

## Known Limitations and Deferred Work

- Pairing grants full owner access, not access restricted to one Session. Use the separate paired-client capability for restricted sharing.
- An unknown creation or approval outcome is not a denial. Applicants retry the same private credential; owners inspect the current list rather than assuming a failed response rolled back an approval.
- There is no per-device logout or revocation list. Cookies have a fixed expiry, and signing-key rotation revokes all Remote browsers together.
- Advertising a URL does not prove that another device can reach it. Listener binding, proxy routing, firewall policy, and TLS remain deployment responsibilities.
