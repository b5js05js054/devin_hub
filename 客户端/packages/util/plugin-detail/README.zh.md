---
description: "有大小限制的插件详情 Markdown 和包内资源。"
kind: "package-reference"
---

# @deepseek-ai/dsh-plugin-detail

[English](README.md) | 中文

## 概述

无需安装或执行插件即可读取其本地说明。语言依次尝试当前语言、较短前缀、英语。第一个 locale `meta.detail` 指定 Markdown 文件，否则选择不区分大小写的 README。开头的 YAML 元信息不显示。

## 使用本包

[插件管理器](../../boot/plugin-manager/README.zh.md)负责选择包和读取限制。本库拒绝无效声明路径、缺失的声明文档、过大文件和不可读来源。本地读取解析符号链接，不会返回包外文件。

## 模型体验

无；详情读取是展示数据，不增加模型输入。

#### KV 缓存影响

不改变模型请求。

## 已知限制与延期工作

仅读取本地包说明。尚未安装的目录条目没有本地说明。
