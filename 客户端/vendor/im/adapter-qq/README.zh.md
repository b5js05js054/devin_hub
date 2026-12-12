# @deepseek-ai/cordis-plugin-im-adapter-qq

[English](README.md) | 中文

固定版本的官方 QQ 适配器默认导出 `QQBot`。支持群聊、C2C 会话、文本与 markdown 模式、被动回复记账和 v2 网关。平台封装及发布结果语义保持不变。

## 组合

需要 `satori` 和 `http`。GFM 转换需单独挂载 markdown 插件。`transport: none` 允许仅使用 REST 而不建立网关连接；离线测试还会拦截全部 HTTP 请求。真实连接需要操作者拥有的应用凭据。

## 固定源与安全

保留原有包名称、版本和 MIT 许可。[IM manifest（元数据清单）](../README.md) 记录固定源与全部本地差异；保留原有重写日志，不把此适配器描述成逐字复制的 Satori 源码。

导入包不会登录或发送消息。挂载真实适配器是操作者的显式动作；自动化验收只使用离线传输。此副本不包含真实登录脚本、二维码流程或真实消息测试。
