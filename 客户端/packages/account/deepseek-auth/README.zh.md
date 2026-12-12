---
description: "仅限 Host 的官方 DeepSeek 账号与 API key 请求鉴权。"
kind: "package-reference"
---

# @deepseek-ai/dsh-deepseek-auth

[English](README.md) | 中文

## 使用此包

在官方 DeepSeek 消费者之前挂载此服务。每个消费者声明接受的凭据种类、计费选择与目标地址。`candidates()` 返回惰性的 `configured()` 与 `resolve(signal)` 操作；`authorize()` 解析首个可用凭据。存储错误与不可用凭据会停止选择，不会静默改用其他凭据计费。这些操作都不会请求目标服务。

官方 API key 的后备配置是发送到 `https://api.deepseek.com` 的 `DEEPSEEK_API_KEY`，不会发往 `DEEPSEEK_BASE_URL` 选择的部署。模型提供方通过 effect 所属的 `connect()` 注册连接自己的部署和凭据引用。账号默认部署可以跟随 `DEEPSEEK_BASE_URL`，但账号提供方仍会核准实际目标地址。绝对目标地址必须与所选部署同源，且不得包含内嵌凭据。

## 模型体验

### 官方请求鉴权

#### What the model sees

鉴权只改变请求头，不改变模型消息、工具定义或 Session 数据。它绝不替代白岚的 relay-license、relay-account 或 llm-relay。

#### Token effect

无；凭据选择不增加模型输入 token。

#### KV Cache effect

无；鉴权不会改变模型可见的前缀。

## 已知限制与后续工作

授权值含有秘密，仅限 Host 使用：不得记录日志、持久化、注入浏览器或经 Remote 方法返回。消费者负责传输超时、拒绝重定向、处理 HTTP 拒绝，以及在账号凭据被撤回后取消请求。此包使用当前账号提供方的 `resolveToken` 与 `rejectToken` 操作，不会发起登录或切换账号。
