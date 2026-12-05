# MCP tool discovery benchmark

English | [中文](README.zh.md)

A cold Agent reads the public label on the violet specimen. An isolated Cordis profile connects the production MCP client to a loopback server with 0, 20 or 200 read-only label tools. A second loopback endpoint receives the production DeepSeek Messages adapter's HTTP requests. Its deterministic responses depend on the declarations and tool results that actually arrive. Run the [benchmark](tool-discovery.bench.ts) from the repository root.

```sh
pnpm exec vitest run --config vitest.bench.config.ts benchmarks/tool-discovery/tool-discovery.bench.ts
```

| Registered tools | Presentation | First body (bytes) | First tools array (bytes) | Model requests per trial | Successful tool calls / attempts | Successful target reads / trials with a target |
|---:|---|---:|---:|---:|---:|---:|
| 0 | Eager | 262 | 0 | 1 | — | — |
| 0 | Discovery | 262 | 0 | 1 | — | — |
| 20 | Eager | 4,407 | 4,136 | 2 | 3/3 | 3/3 |
| 20 | Discovery | 703 | 432 | 4 | 9/9 | 3/3 |
| 200 | Eager | 41,767 | 41,496 | 2 | 3/3 | 3/3 |
| 200 | Discovery | 703 | 432 | 4 | 9/9 | 3/3 |

Each row uses three fresh profiles. The first body value comes from the HTTP Content-Length and is checked against the UTF-8 JSON body. The tools array is measured by itself and counts as zero when absent. When no target exists, the Agent ends after one request with zero tool calls. With a target, the server records one MCP read per trial. The discovery path also makes one search and one activation call per trial.

These measurements use the same prompt, model route and label schema in each mode. Round trips count model requests, including the final response. Tool outcomes measure this fixed response policy on loopback. Live model choice, provider latency and billing are outside the workload.
