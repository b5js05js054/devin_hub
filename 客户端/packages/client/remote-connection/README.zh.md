---
description: "远程访问地址、单次二维码登录、私有链接与所有者批准的浏览器配对。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-remote-connection

[English](README.md) | 中文

## 使用此包

将此可选 Host/Client 插件与 [Connection](../connection/README.zh.md)、WebServer 和可写凭据服务组合。它授予完整所有者权限，不替代实验性的受限 Session paired-client 包，也不替代白岚中转鉴权。公布的访问地址必须是不含查询、片段或内嵌凭据的纯净 HTTP(S) 应用目录。`publicUrl` 覆盖 Web 应用公布的地址；两者均未提供时使用监听器来源。Connection 必须信任公布的主机地址，网络访问仍要求监听器可达且部署路由正确。

二维码邀请把随机单次凭据放在 URL 片段中。交互页面在 POST 提交之前将片段从浏览器历史中移除。状态查询与取消使用独立的非秘密标识符。重新生成会替换上一份邀请；成功兑换已签发浏览器会话后，取消不能将其撤销。不得记录邀请 URL、持久化它，或把它复制进普通状态数据。

可复用的私有登录链接使用独立的 [Token 提供方](../../host/authentication-token/README.zh.md)，不使用二维码凭据或 Desktop 私有秘密。未挂载 Token 的外部鉴权组合没有此链接。纯净访问地址不是私有登录链接；分享后者会授予所有者权限，直到进程 token 改变。

配对申请方在创建之前保留浏览器生成的 UUID 与随机私有凭据。重复创建保留原申请、显示码、固定到期时间及首次提交的决定。八字符显示码供所有者比对，不用于鉴权。所有者看到的是连接实际观测的来源 IP，不读取转发头，也看不到申请方秘密。只有私有申请凭据才能领取批准后的 Remote cookie；在申请到期前重试会返回相同 cookie，不延长其有效期。已拒绝、已取消或已过期的申请不能签发 cookie。

| 配置 | 默认值 | 含义 |
|---|---|---|
| `publicUrl` | Web 应用公布的地址或监听器来源 | 纯净应用目录 |
| `cookieMaxAgeDays` | `30` | Remote 浏览器会话的固定存活整天数 |
| `ticketLifetimeMs` | `120000` | 单次二维码存活期 |
| `pollIntervalMs` | `1000` | 所有者邀请状态刷新间隔 |
| `pairing.requestTtlMs` | `300000` | 申请的固定存活期，包括批准后的投递重试 |
| `pairing.maxRequests` | `32` | 保留的申请数，包括到期前的终态申请 |
| `pairing.requestIntervalMs` | `1000` | 进程内创建申请的最短间隔 |
| `pairing.pollIntervalMs` | `2000` | 申请方与所有者列表的最短轮询间隔 |
| `pairing.requestTimeoutMs` | `10000` | 匿名请求体的完整读取期限 |

## 浏览器控件

可信匿名根请求返回不含私有启动数据的 401 登录页。显式 `?login=qr` 对已鉴权浏览器仍然可用。页面提供所有者批准的访问申请，只显示比对码，并在结果未知及取消重试时于内存中保留同一私有申请身份。轮询遵循 Host 间隔；离开页面会中止请求并清除定时器。仅在独立 Token 提供方挂载时显示令牌输入。在 Client locale 服务启动前，匿名页拥有英语和中文文案。

仅浏览器可用的设置入口先展示访问地址，再展示二维码登录，并通过声明的内容与扩展 slot 追加选项。复制私有登录链接与创建二维码是独立操作。只有待使用的邀请显示二维码凭据；取消、到期、替换或操作结果未知时都会隐藏它。剩余存活期以浏览器单调时钟计算。

批准卡片仅在挂载时通过 Client Resources 按 Host 间隔读取待处理申请。允许或拒绝完整所有者访问前，应比对申请方显示码与来源 IP。决定结果未知时保留该行，等待核对。失去访问权限会移除提供方与决定通知。英语、中文、日语、西班牙语、法语、德语、俄语和葡萄牙语文案均由 locale 拥有。

## 鉴权与生命周期

Remote cookie 使用独立的 `client-remote-connection/browser-session` 凭据记录。它绑定主机地址，仅限当前主机，带有 `Path=/`、`HttpOnly` 和 `SameSite=Strict`；只有接收请求的监听器 TLS 协议决定是否附带 `Secure`。明文 HTTP 会暴露传输中的持有者凭据。网络部署应使用 TLS；转发头不能决定可信来源。每次匿名兑换和已鉴权 API 请求仍必须通过 Connection 的 Host/Origin 检查。

邀请摘要、申请方秘密、决定及保留的投递 cookie 均只在进程内保存且数量有界。卸载会撤下 Remote 验证器、中止其 Peer、取消进行中的申请读取，并清除邀请与申请。持久化签名密钥在重新加载后保留，因此插件重新挂载后，未过期 cookie 可以再次通过鉴权。清除该记录并重启可撤销这些 cookie。

## 模型体验

### 浏览器鉴权

#### What the model sees

无；此包改变浏览器准入和所有者控件，不改变模型消息、工具或 Session 记录。

#### Token effect

无；浏览器鉴权不增加模型输入 token。

#### KV Cache effect

无；鉴权不改变模型可见的前缀。

## 开发验证

根 Vitest 的 `checked-host-fixtures` project 在运行真实 Loader 测试前准备 Host 声明并编译独立的 [Host 夹具](test-support/host/tsconfig.json)。Client 夹具只消费发射出的传输声明与 JavaScript，不导入 Host 服务类型。生产构建不包含这些测试专用产物。

## 已知限制与后续工作

- 配对授予完整所有者权限，不限于某个 Session。受限分享应使用独立的 paired-client 能力。
- 创建或批准结果未知不等于被拒绝。申请方使用相同私有凭据重试；所有者查看当前列表，不假定响应失败会回滚批准。
- 没有逐设备退出或撤销列表。cookie 按固定时间到期，轮换签名密钥会一起撤销所有 Remote 浏览器。
- 公布 URL 不代表另一台设备一定能访问它。监听器绑定、代理路由、防火墙策略与 TLS 仍由部署负责。
