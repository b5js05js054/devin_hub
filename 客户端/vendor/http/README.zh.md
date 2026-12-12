# @deepseek-ai/cordis-plugin-http

[English](README.md) | 中文

IM 依赖闭包使用的固定版本可调用 HTTP 服务。默认导出为 `Http`；通过 Cordis Loader 挂载以提供 `ctx.http`。保留固定 vendor 包版本、公共请求 API、multipart 转换和 MIT 许可。

## API 与归属

服务配置、作用域拦截配置和单次请求选项依次生效。后来的 headers 对象替换原对象，不会合并凭据。支持 HTTP(S)、WebSocket、`file:`、`data:`，以及 IM core 贡献的 `satori:` 路由；导入时不发请求。挂载适配器可能启动其显式配置的通信。原始源码为 Cordis 标签 `v4.0.0-rc.13`、提交 `bc9fae7a92de7f74417e54eaf3decdecf71f937a`；rc7 兼容差异记录在根 vendor 日志。

## 固定源

[根 vendor manifest（元数据清单）](../README.md) 负责记录固定源与本地修改日志。[保留的上游 README](UPSTREAM.md) 保存所提供的文档；[IM 源码指纹](../im/source-fingerprints.json) 标识精确输入字节，[Lead 接线资料](../im/lead-wiring.json) 记录根依赖注册。不替换任何已有 vendor 源码。
