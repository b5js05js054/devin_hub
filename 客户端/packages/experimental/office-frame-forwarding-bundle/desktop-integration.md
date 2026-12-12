# Desktop native preview integration

English | [中文](desktop-integration.zh.md)

## Process ownership

Electron Main owns presentation controls and, when packaged, native ingress resources. Desktop Host exposes only generic transport and receiver descriptors. The experimental shared-texture plugin owns the Host provider, exclusive claims, and native hop connections; frame forwarding owns receivers, and Office owns document processes. Release apps must not import or depend on these experimental packages. Client code receives only receive-channel ids and borrowed frames; producer credentials stay in Host memory and must not appear in Remote output or logs. No Office application, account, download, installation, or desktop automation is part of these plugins.

## Required Desktop hooks

Create `createDesktopSharedTextures(app.getAppPath(), () => mainWindow)` once per Desktop runtime. Pass `channels: [textures.channel]` and the absolute `frameReceiverPath` into each `DesktopHostProcess`. Route Host failure and stop completion through `textures.dispose()`. On a committed cross-document navigation, renderer loss, or window close, await `textures.reset()`; a cancelled or same-document navigation does not invalidate leases. On a GPU process exit, call `textures.reset({ gpuProcessGone: true })` so adapter discovery is renewed.

The product preload exposes `dshDesktop.textures` with `onFrame(listener): disposer`. Each listener receives `{ frame: VideoFrame, metadata: unknown, release(): void }`. It releases every delivered lease only after the consuming GPU operation completes. Removing the listener stops future delivery but does not release already-delivered leases. Refuse frames before import if no consumer is registered. A lost GPU synchronization invalidates the producer surface rather than returning write credit.

Main uses `dsh-desktop:shared-texture`, `dsh-desktop:shared-texture-imported`, and `dsh-desktop:shared-texture-released`. Import/release acknowledgements must come from the current product document's main frame. The import handler accepts `(id: number, result: unknown)` and validates the result; the release handler accepts `(id: number)`. Neither handler accepts a native handle from the page.

Desktop Host parses an optional absolute `--frame-receiver-path` and provides `desktopFrameReceiver: { path }` only when supplied. It exposes `desktopTextureTransport` with `request(request, timeoutMs): Promise<unknown>` and `onDisconnect(listener): disposer`; the experimental plugin injects that carrier and provides its own Host subclass. The carrier owns process listeners, positive request ids, request deadlines, and pending-request settlement on malformed replies, disconnection, or app-scope disposal. Removing a provider listener does not close the carrier.

Control messages are `{ type: 'shared-texture', requestId, request }`, where request is `{ op: 'capabilities' }` or `{ op: 'adapter-luid', timeoutMs }`. Replies echo requestId and contain exactly one of value/error. The experimental provider validates capability values `{ supported, reason?, pid, hop?: { addon }, ingress?: { endpoint } }`: PID is a positive integer, addon is absolute, and endpoint is nonempty. A supported result requires both hop and ingress; the provider never invents native endpoints. An adapter reply is a normalized lowercase LUID string or null. Frames and settlements use native transport, not JSON process IPC.

## Required document-preview hooks

The preview owner declares `sidebar.right.tab.document.office.native` and `sidebar.right.tab.document.office.native.action` as single, session-scoped slots with the existing tab-info hook. The native body receives the existing `DocumentBodyOwner` data plus `onNativeUnavailable(): void`; the action receives `{ content }`, including the current document address and revision. No Host path is derived from a resource address: open requests carry explicit Session identity and path, and authorization resolves the file from the Session workspace.

The owner chooses native only for DOCX/XLSX/PPTX when both Desktop transport and local Host availability succeed. A failed native attempt calls `onNativeUnavailable` once per tab revision and returns to the existing PDF body for Word/PowerPoint or spreadsheet/table body for Excel. Reload/source revision creates a new native attempt. Keep the current `officeToPdf` Remote and existing spreadsheet behavior; importing this optional capability does not migrate them.

## Native prerequisites and evidence

LibreOffice Kit 0.2.4 exports `/editor`; its `OpenDocumentOptions.writable` defaults to false, and only literal true enables editing. Native preview passes false explicitly and never exposes saving or snapshots. Its `RuntimeInfo.nativePreview` separates native conversion from native interactive rendering. Kit 0.1.5 has neither export nor field and cannot provide this capability. The existing converter operations remain available in 0.2.4; their runtime regression results must be collected separately.

The installed 0.2.4 `frame-forwarding/sdk.json` declares protocol version 2 and capabilities `transferable-tx` and `producer-local-handles`, matching the receiver required by this consumer. The sink uses `dsh_shared_texture_sink_v2`; its matching receiver/hop/ingress must be packaged and validated for the target architecture. That native payload is not delivered in this checkout. Main reports `{ supported: false, reason: 'native-payload-unavailable', pid }`, adapter discovery rejects, and the optional provider does not load a hop or fabricate a native sink. Activating the optional bundle does not make native rendering available; it remains out of shipped defaults. An unavailable receiver, native runtime, compositor, or local file authorization must not disable existing fallback previews.

## Unverified native behavior

Loader tests with a fake external engine or texture transport establish composition, request policy, cancellation, and ownership only. They do not validate native devices, Office fidelity, GPU synchronization, adapter transitions, texture allocation, clipboard fidelity, selection alignment, zoom timing, page/sheet changes, animation, fullscreen, or crash recovery on actual Windows/macOS Desktop builds. Those require separately authorized native-device acceptance.
