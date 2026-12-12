# @deepseek-ai/cordis-plugin-im-adapter-telegram

[English](README.md) | 中文

固定版本的 MTProto 适配器，可连接 Telegram 机器人或用户账号。默认导出 `TelegramBot`；配置、存储接口、渲染模式、资源准备、流和分类错误均保留所提供的公共导出。

## 组合

需要 `satori`、`http` 和 `telegram-store`。存储接口在使用前持久化授权，并串行写入状态表；`MemoryTelegramStore` 仅在当前进程内有效。必须显式提供操作者拥有的 `apiId`、`apiHash`，以及账号令牌或导出会话。

## 固定源与安全

保留原有包名称、版本和 MIT 许可。[IM manifest（元数据清单）](../README.md) 记录固定源与全部本地差异；保留原有重写日志，不把此适配器描述成逐字复制的 Satori 源码。

导入包不会登录或发送消息。挂载真实适配器是操作者的显式动作；自动化验收只使用离线传输。此副本不包含真实登录脚本、二维码流程或真实消息测试。
