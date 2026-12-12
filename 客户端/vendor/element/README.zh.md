# @deepseek-ai/cordis-element

[English](README.md) | 中文

固定于所提供 alpha.4 源码的元素解析器与序列化器，保留原 vendor 包名称和版本。它提供强类型 IM 词汇使用的非类型化元素运行时；不是 Cordis 服务，没有网络生命周期。

## API 与归属

导出工厂、解析器、转换辅助函数、转义函数和自动 JSX 运行时。IM 字面文本语义由独立的 `@deepseek-ai/satori-element` 词汇负责。保留原 MIT 许可与上游 README；原始源码提交为 <https://github.com/cordiverse/element> 的 `14acf617dc60b644ff27d3ae518df86b0fe1377b`。

## 固定源

[根 vendor manifest（元数据清单）](../README.md) 负责记录固定源与本地修改日志。[保留的上游 README](UPSTREAM.md) 保存所提供的文档；[IM 源码指纹](../im/source-fingerprints.json) 标识精确输入字节，[Lead 接线资料](../im/lead-wiring.json) 记录根依赖注册。不替换任何已有 vendor 源码。
