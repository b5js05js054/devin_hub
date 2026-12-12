# @deepseek-ai/cordis-fetch-file

[English](README.md) | 中文

HTTP 服务使用的固定版本 `file:` URL 获取实现。保留 Node 与浏览器入口、原 vendor 包版本和 MIT 许可。它是库，不是应用启动器。

## API 与归属

Node 入口读取本地文件并确定 MIME 类型，在文件探测前和探测期间传播取消。文件系统失败转换为 HTTP 风格响应；调用方取消会拒绝，而不是变成状态 500。浏览器入口保留所提供的行为。原始源码提交为 <https://github.com/cordiverse/fetch-file> 的 `d8c5985df2b3b32a842bc7e04d7f6da5a5d8c0ed`。

## 固定源

[根 vendor manifest（元数据清单）](../README.md) 负责记录固定源与本地修改日志。[保留的上游 README](UPSTREAM.md) 保存所提供的文档；[IM 源码指纹](../im/source-fingerprints.json) 标识精确输入字节，[Lead 接线资料](../im/lead-wiring.json) 记录根依赖注册。不替换任何已有 vendor 源码。
