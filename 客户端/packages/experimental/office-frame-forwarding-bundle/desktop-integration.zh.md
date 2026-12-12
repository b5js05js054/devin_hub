# Desktop 原生预览集成

[English](desktop-integration.md) | 中文

## 进程所有权

Electron 主进程拥有呈现控制，以及已打包时的原生 ingress 资源。Desktop Host 仅暴露通用传输和接收器描述符。实验共享纹理插件拥有 Host 提供者、独占声明及原生 hop 连接；帧转发拥有接收器，Office 拥有文档进程。正式应用不得导入或依赖这些实验包。Client 代码只接收接收通道 id 和借用帧；生产者凭据保留在 Host 内存，绝不能出现在 Remote 输出或日志中。这些插件不包含 Office 应用操作、账号、下载、安装或桌面自动化。

## 必需的 Desktop hooks

每个 Desktop 运行实例创建一次 `createDesktopSharedTextures(app.getAppPath(), () => mainWindow)`。向每个 `DesktopHostProcess` 传入 `channels: [textures.channel]` 和绝对路径 `frameReceiverPath`。Host 失败及停止完成时调用 `textures.dispose()`。已提交的跨文档导航、渲染器丢失或窗口关闭时，等待 `textures.reset()`；已取消导航或同文档导航不使租约失效。GPU 进程退出时调用 `textures.reset({ gpuProcessGone: true })`，以重新发现适配器。

产品 preload 暴露 `dshDesktop.textures`，提供 `onFrame(listener): disposer`。每个监听器接收 `{ frame: VideoFrame, metadata: unknown, release(): void }`。只有消费帧的 GPU 操作完成后，才释放每个已交付租约。移除监听器停止后续交付，但不释放已交付租约。没有注册消费者时，在导入前拒绝帧。GPU 同步丢失时使生产者表面失效，而不是归还写入额度。

主进程使用 `dsh-desktop:shared-texture`、`dsh-desktop:shared-texture-imported` 和 `dsh-desktop:shared-texture-released`。导入及释放确认必须来自当前产品文档主 frame。导入处理器接收 `(id: number, result: unknown)` 并校验结果；释放处理器接收 `(id: number)`。两个处理器都不从页面接收原生句柄。

Desktop Host 解析可选绝对路径 `--frame-receiver-path`，仅在提供路径时注册 `desktopFrameReceiver: { path }`。它暴露 `desktopTextureTransport`，具有 `request(request, timeoutMs): Promise<unknown>` 和 `onDisconnect(listener): disposer`；实验插件注入该传输，并提供自己的 Host 子类。传输拥有进程监听器、正整数请求 id、请求截止时间，以及回复格式错误、断线或应用作用域 dispose（资源释放）时的待完成请求结算。移除提供者监听器不关闭传输。

控制消息是 `{ type: 'shared-texture', requestId, request }`，其中 request 为 `{ op: 'capabilities' }` 或 `{ op: 'adapter-luid', timeoutMs }`。回复回显 requestId，且只能包含 value/error 之一。实验提供者校验能力值 `{ supported, reason?, pid, hop?: { addon }, ingress?: { endpoint } }`：PID 为正整数，插件路径为绝对路径，端点非空。支持结果必须同时具有 hop 和 ingress；提供者绝不虚构原生端点。适配器回复为规范化的小写 LUID 字符串或 null。帧和结算使用原生传输，而不是 JSON 进程 IPC。

## 必需的文档预览 hooks

预览所有者将 `sidebar.right.tab.document.office.native` 和 `sidebar.right.tab.document.office.native.action` 声明为 single、session 作用域 slot，并使用既有 tab-info hook。原生 body 接收既有 `DocumentBodyOwner` 数据及 `onNativeUnavailable(): void`；action 接收 `{ content }`，其中包含当前文档地址及版本。不能从资源地址推导 Host 路径：打开请求携带显式 Session 身份和路径，授权从 Session 工作区解析文件。

只有 DOCX/XLSX/PPTX，且 Desktop 传输和本地 Host 可用性均成功时，所有者才选择原生预览。失败的原生尝试在每个标签页版本调用一次 `onNativeUnavailable`，然后 Word/PowerPoint 回到既有 PDF body，Excel 回到电子表格/表格 body。重新加载或来源版本变化创建新的原生尝试。保留当前 `officeToPdf` Remote 及既有电子表格行为；导入此可选能力不迁移它们。

## 原生前置及证据

LibreOffice Kit 0.2.4 导出 `/editor`；其 `OpenDocumentOptions.writable` 默认为 false，只有字面量 true 才启用编辑。原生预览显式传 false，且不暴露保存或快照。其 `RuntimeInfo.nativePreview` 区分原生转换与原生交互呈现。Kit 0.1.5 没有该导出或字段，不能提供此能力。既有转换器操作在 0.2.4 中仍然存在；运行时回归结果需要单独收集。

已安装的 0.2.4 `frame-forwarding/sdk.json` 声明协议版本 2 及能力 `transferable-tx`、`producer-local-handles`，与此消费者要求的接收器匹配。sink 使用 `dsh_shared_texture_sink_v2`；需要按目标架构打包并校验匹配的 receiver/hop/ingress。当前检出尚未交付该原生载荷。主进程报告 `{ supported: false, reason: 'native-payload-unavailable', pid }`，适配器发现拒绝，可选提供者不加载 hop，也不伪造原生 sink。启用可选 bundle 并不会使原生呈现可用；它仍不进入已交付默认组合。接收器、原生运行时、合成器或本地文件授权不可用时，不能禁用既有回退预览。

## 未验证的原生行为

使用 fake 外部引擎或纹理传输的 Loader 测试只验证组合、请求策略、取消及所有权。它们不验证原生设备、Office 保真度、GPU 同步、适配器切换、纹理分配、剪贴板保真度、选区对齐、缩放时序、页面/工作表切换、动画、全屏，或真实 Windows/macOS Desktop 构建中的崩溃恢复。这些项目需要另行授权的原生设备验收。
