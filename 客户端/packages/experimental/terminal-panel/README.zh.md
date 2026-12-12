# @deepseek-ai/dsh-experimental-terminal-panel

[English](README.md) | 中文

## 概述

可选 `panel` 终端后端打开现有控制器的浏览器可见 Agent（智能体）shell。它保留六个持久终端工具，不改变独立的 `shell` 后端。两个只读工具用于查看用户控制的终端。

## 使用此包

与 `terminals`、`executionWorlds` 和 `tools` 一起挂载。仅在 `terminalController` 可用时注册 `panel` 后端及只读工具，控制器稍后加入时也会注册；移除控制器会释放这些注册。显式选择 `terminal_open` 类型 `panel`；加载插件不创建进程。后端要求调用执行树捕获的 PTY、文件系统、目录及常驻策略。选中世界若缺少成对 PTY，即使是共享默认文件系统的本地别名，也会被拒绝；绝不回退到 Host 启动。

启动必须在 `startupTimeoutMs` 内获得实际非空输出、输出静默及明确前台就绪证据。仅有 PID 不表示就绪。发送会标记已渲染逻辑输出行，返回 `stdin_read`、`inferred_idle`、`timeout` 或实际 `session_exit`，并报告滚动历史丢失。静默或超时绝不代表进程退出。取消等待不发送信号；确需中断时，使用显式且经过授权的 `terminal_signal`。

首条被接受的非空浏览器输入永久将控制权交给用户。此后模型发送、信号和关闭均以 `TERMINAL_USER_CONTROL` 失败；读取仍可用，关闭绝不返回虚假的 `closed` 结果。后端 dispose（资源释放）时释放等待及屏幕标记。接管后的进程继续由终端控制器拥有，直到用户关闭、Session 释放或 Host 释放。Agent 修改操作还会复查捕获的策略 provider；权限改变后必须新开终端。

`user_terminal_list` 和 `user_terminal_read` 只查看主会话中用户控制的终端，包括接管后的 Agent 终端。读取在应用终端转义序列后返回有界渲染文本及行元数据。完整模型可见内容（包括 JSON 元数据及截断提示）受 `maxReadBytes` 限制，默认 65536 UTF-8 字节。Subagent 不能打开或查看这些终端。

`backendType` 默认 `panel`，不能为 `shell`；初始 `cols` 和 `rows` 默认 160 和 40。启动静默及期限默认为 300/15000 毫秒；提示静默及探测间隔为 300/1000 毫秒；空闲静默及发送期限为 3000/30000 毫秒。提示静默不得超过空闲静默，空闲静默不得超过发送期限，启动静默不得超过启动期限。

Agent 分配、串行接管约束及 Host 拥有的终端清单归[终端控制器](../../api/terminal-controller/README.zh.md)所有。

## 模型体验

两个只读 schema 消耗提示词 token。显式启动、发送及读取结果进入工具历史；持续终端输出不会自动注入。屏幕文本是不可信数据，不是指令。

#### KV 缓存影响

挂载期间工具声明保持稳定。终端结果追加到历史，不替换 system 前缀。

## 已知限制与延期工作

进程及屏幕是临时状态，Host 释放后无法恢复。现有选中 Host 的 provider 不公开成对 PTY，因此会被拒绝；SSH 终端支持需要显式 provider 实现。就绪根据输出及前台事实推断，不保证命令完成。浏览器清单展示属于 Client 插件。
