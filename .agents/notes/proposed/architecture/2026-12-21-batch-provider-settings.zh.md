# Agent Note: Batch Provider 配置设置

Status: proposed

[English](2026-12-21-batch-provider-settings.md) | 中文

## Problem

Batch Chat 目前只有占位页面，也没有配置任何 Batch API 目标。批处理任务与聊天服务商的形态不同：它需要基础 URL、独立的 batches 与 files 端点、完成窗口、较长的请求超时、轮询间隔、额外请求头和备注。复用 `user_provider` 行会把仅适用于聊天的字段和生命周期假设带入批处理链路，而把配置存放在 SQLite 之外又会让迁移、排序和渲染进程缓存收敛更困难。

本文只覆盖服务商配置层。批处理任务创建、轮询、文件上传/JSONL 处理、会话接入、按模型资格/定价、实时连接测试以及用量/费用归因都是明确的非目标。

## Proposal

### 使用独立表存储批处理服务商

通过增量迁移（`0064`）新增 `batch_provider` SQLite 表。每行包含 `id`、`type`（内置 `openai` 或 `custom`）、`name`、JSON `api_keys`、JSON `settings`、`is_enabled`、`is_builtin`、分数 `order_key` 和时间戳。大小写不敏感的唯一名称用于防止混淆重复项；CHECK 约束校验类型、非空名称和非空 `settings.baseUrl`。

`settings` 以 JSON 存储，`baseUrl` 必填，可选字段包括 `batchesPath`、`filesPath`、`defaultCompletionWindow`、`timeout`、`pollIntervalMs`、`extraHeaders` 和 `notes`。PATCH 采用 RFC 7396 合并补丁语义：未提供的键保留，`null` 删除可选键，`baseUrl` 不可删除。读取时用严格 schema 校验合并后的设置。

### 惰性初始化并保护内置 OpenAI 服务商

当不存在内置行时，`BatchProviderService.ensureBuiltin()` 在串行写事务中初始化一条默认禁用的 OpenAI 行。该操作幂等，并在首次需要的内读写路径执行。内置行可以编辑、配置代理基础 URL、启用或禁用，但删除会被带类型的 `INVALID_OPERATION` 错误拒绝。自定义行可以删除。调用方不能创建另一个 `openai` 服务商。

服务采用仓库的命名单例模式、`withWriteTx`、排序键辅助函数、类型化 `DataApiErrorFactory` 错误以及提交后的数据变更通知。API 密钥子资源返回父级 `BatchProvider`，使渲染进程状态可一次往返刷新。

### 在独立设置分区中配置服务商

在设置菜单中将“Batch Provider”紧邻“Model Provider”下方注册。页面列出服务商，显示内置标记、启用开关和仅对自定义行显示的删除操作，并提供“添加批量服务商”抽屉。编辑器在失焦时自动保存；高级字段（超时、轮询间隔、额外请求头、备注）默认折叠。校验会在发出 PATCH 前拒绝无效 http(s) URL、空名称、非正数计时器和格式错误的请求头 JSON。发送 PATCH 期间开关保持禁用。

Batch Chat 通过“配置服务商”操作链接到该页面。设置搜索索引页面字段，且每个索引锚点都存在于渲染的 TSX 中。所有渲染进程语言都翻译了用户可见字符串，且不保留占位值。

### 保持该层无网络请求

本次迭代不会向 `/v1/batches`、`/v1/files` 或任何上传端点发出请求，仅持久化和编辑配置。连接测试与批处理生命周期执行将在后续迭代提供，并应消费已保存的服务商记录而不是重复定义设置。

## Alternatives considered

- 通过扩展字段复用 `user_provider` 行：不采用，因为聊天端点、模型目录和服务商预设不适配 Batch API 配置，还会耦合彼此独立的生命周期。
- 将批处理服务商存入偏好设置或平面文件：不采用，因为列表需要排序、约束以及与其他业务数据一致的 SQLite 迁移行为。
- 在应用启动时立即初始化内置服务商：不采用，以避免触碰从不使用批处理功能的数据库；惰性初始化幂等且保持启动开销低。
- 仅靠约定让内置 OpenAI 行不可删除：不采用，因为 API 必须返回类型化错误，且测试应锁定该保护。

## Acceptance criteria

- AC1 — 设置导航在“Model Provider”正下方显示“Batch Provider”，并由排序测试锁定。 (verification: renderer — settings menu test)
- AC2 — 迁移 `0064` 增量创建 `batch_provider`，包含类型、名称和基础 URL 约束，并保留已有行。 (verification: unit — migration upgrade test)
- AC3 — 内置 OpenAI 服务商惰性初始化一次，默认禁用，可编辑和禁用，删除会以 `INVALID_OPERATION` 拒绝。 (verification: unit — service tests)
- AC4 — 自定义服务商支持增删改查与排序；重复名称按大小写不敏感冲突，调用方创建的 `openai` 服务商被拒绝。 (verification: unit — service tests)
- AC5 — 设置 PATCH 使用合并补丁语义，保留未提供的键，`null` 删除键，并拒绝空白或非 http(s) 基础 URL。 (verification: unit — service tests)
- AC6 — API 密钥子资源支持新增、列出、更新、替换和删除密钥，并返回更新后的父级服务商。 (verification: unit — service tests)
- AC7 — 渲染进程列表显示内置标记，对内置行隐藏删除，发送期间禁用开关，编辑器自动保存并带有校验和默认折叠的高级字段。 (verification: renderer — component tests)
- AC8 — 配置层不会向批处理、文件或上传端点发出网络请求。 (verification: unit — static source assertion)
- AC9 — 页面设置搜索条目可解析到现有 DOM 锚点，所有新增语言键均已翻译且没有 `[to be translated]` 占位符。 (verification: renderer — search index tests and locale checks)
- AC10 — Batch Chat 的“配置服务商”操作打开 Batch Provider 设置路由。 (verification: renderer — route/menu test and manual check)

## Risks

该 schema 有意保持精简，批处理执行链路落地后可能需要增量字段；迁移应保持增量并保留已有行。`settings` JSON 列依赖服务层校验和基础 URL CHECK 约束，因此直接 SQL 写入仍可能产生语法有效但语义异常的载荷。内置 OpenAI 假设使用 `https://api.openai.com/v1` 以及 `/batches` 和 `/files`；需要不同认证方式的服务商（例如 Azure 风格查询参数）未来可能需要更多请求头或认证字段。目前尚不存在网络行为，因此验证无法证明与真实 Batch API 的实时兼容性。
