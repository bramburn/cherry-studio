# Agent Note: Batch 对话运行时

Status: proposed

[English](2026-12-22-batch-conversation-runtime.md) | 中文

## Problem

Batch Chat 已有服务商（`batch_provider`），但还不能发送一轮消息、携带历史上下文、持久化对话或观察远程 Batch API 任务。首个运行时迭代需要把现有对话外壳变成持久的批处理对话界面，同时遵守仓库的数据、IPC、文件、AI 和任务运行时约定。

批处理轮次与聊天轮次不同：每轮是一条不流式的 JSONL 行，请求会立即返回远程 batch id，可见结果只有在轮询并下载输出文件之后才出现。应用重启不能丢失任务或重复轮询。每一轮都必须提交同一会话的完整历史，而不能只提交最后一条消息。

本文只覆盖对话运行时。Batch Chat 内的流式聊天、新聊天时分叉会话、聊天服务商资格/定价、把用量/费用归因到 `ai_usage_record`、以及实时服务商连接测试都不是目标。批处理轮次用量保存在 `batch_session_message.stats` 上；只有压缩可能调用普通的一次性 AI 管道（因此可能写 `ai_usage_record`）。

## Proposal

### 以五张增量表持久化批处理数据

新增迁移 `0065_chief_odin`，包含 `batch_session`、`batch_session_message`、`batch_request`、`batch_request_file` 和 `batch_session_message_file_ref`。会话保存服务商、可选模型/model-id、endpoint、JSON 设置、JSON 压缩设置、排序键和最后活动时间。消息保存唯一的 `(session_id, turn_index)` 顺序、角色、JSON 消息数据、派生可搜索文本、状态、请求/模型/统计/压缩列和时间戳。

`batch_request` 保存一次持久化远程提交：从 draft 到终态（`completed`、`failed`、`expired`、`cancelled`）的状态、远程 id、文件 id、轮询计划、计数、用量、错误、幂等键和取消意图。`batch_request_file` 按角色记录 input/output/error 的 `FileEntry`。部分唯一索引阻止按 `idempotency_key` 重复活跃轮询；CHECK 约束强制终态清空 `next_poll_at`、非预提交状态必须有远程 id、轮询间隔至少 15 秒。文件引用通过现有持久化 file-ref 系统注册，使附件和产物参与清理。

轮次索引是确定性的：用户轮从 0 开始，助手占位消息占用下一个索引，压缩摘要是 `turn_index=-1` 的单个系统行。只使用会话模式 A：每一轮都提交同一会话的完整既往成功历史；不存在 fork-on-new-chat 或 `forked_from_session_id`。

### 每轮提交一行 JSONL 请求

`BatchSubmitService` 校验活跃请求、会话、服务商和 endpoint，在同一串行写事务中检查重复活跃提交，可选执行自动压缩，然后插入用户行、助手占位行以及一条输入 JSONL `FileEntry`。JSONL 行为 `{ custom_id: <request id>, method: "POST", url: <session endpoint>, body: { model, messages, stream:false, max_tokens? } }`。

`BatchHistoryBuilder` 组合会话系统提示、最新压缩摘要，以及仅既往成功的用户/助手对；失败轮次被排除。`BatchAttachmentMaterializer` 把文本、文件和图片部件转换为 OpenAI 兼容内容，尽可能提取文档文本，并对不支持的图片记录省略说明而不丢弃轮次。`BatchInputBuilder` 在传输上传前解析模型并估算上下文。

OpenAI 兼容传输（`src/main/ai/batch/transports`）使用 `purpose=batch` 上传多部分 JSONL，创建/检索/取消 batch，并使用 bearer 认证加服务商额外请求头下载输出/错误文件。远程状态直接映射；未知状态保留之前的本地状态。传输错误携带 status/code/category/retryable/截断 body，且绝不记录密钥。

### 用 JobManager 持久轮询并支持重启恢复

`BatchRequestService` 负责请求状态转换、每个任务一次强制轮询、退避、结算和终态无操作。瞬时网络/5xx/429 失败会增加 `poll_attempts`、设置有界指数退避、保持请求非终态并重新调度。不可重试失败会把请求标记为失败，并用错误结果替换助手占位消息。完成的 batch 只解析匹配的 `custom_id`，把输出/错误下载到本地文件条目，结算请求计数/用量/completed-at，并把助手 `batch-status` 部件替换为 `batch-result`。

`BatchPollService` handler 类型 `batch.poll` 在现有 JobManager 队列 `batch.poll` 上运行，幂等键为 `batch-poll:<requestId>`。handler 恰好执行一次强制轮询，`onSettled` 为非终态请求重新入队下一次延迟轮询。启动时 `resumePendingPolls` 扫描非终态请求，跳过终态和取消失败请求，并重新设置 `next_poll_at`。手动轮询、取消、间隔修改和恢复对在途映射和终态都是幂等的。上传前取消在本地结算；上传后取消调用传输，并在失败时保持请求继续轮询。

### 使用快速模型压缩，每个已覆盖历史只压缩一次

自动压缩在估算 token 超过模型上下文窗口配置比例时、提交前运行。压缩解析会话快速模型，然后是 `feature.quick_assistant.model_id`，最后是 `chat.default_model_id`；没有可用模型会抛出明确的 `INVALID_OPERATION`。快速模型通过 `AiService.generateText` 运行，使用 utility task、无工具、不流式。最新的系统压缩行被原地更新为摘要和已覆盖轮次索引；原始轮次永不删除。压缩后的构建历史会跳过该摘要已覆盖的配对。压缩失败会在任何服务商批处理调用前中止提交。

### 用轮询卡片呈现对话

`BatchChatPage` 使用真实的会话/消息/请求/服务商/模型数据：会话列表和新建聊天、模型选择器、带内部文件条目（`delete_when_unreferenced`）的文本/文件/图片编辑器、发送门控、`batch.*` 广播事件驱动的 refetch、以及翻译后的错误。`BatchMessageList` 渲染系统压缩摘要、用户附件、助手轮询卡片、带 token 计数和产物下载的完成结果、以及带恢复操作的失败/取消结果。`BatchPollingCard` 显示实时状态、计数、远程 id、错误、锚定到 `next_poll_at` 的倒计时、立即轮询/取消/恢复操作和间隔预设。没有流式 UI。

### 通知与错误分类

提交后的 `notifyDataApiDataChange` 和类型化 `batch.*` IPC 广播使 DataApi 缓存与对话外壳保持最新。`classifyErrorCategory` 驱动可重试与致命错误分类。会话/消息/文件所有权属于 `BatchSessionService`，请求/轮询所有权属于 `BatchRequestService`，提交编排属于 `BatchSubmitService`，压缩属于 `BatchCompactionService`。

## Alternatives considered

- 用批处理标记复用聊天 `message`/`request` 表：不采用，因为轮次配对、远程状态轮询、JSONL 输入、请求文件和终态规则与聊天消息有不同不变量。
- 每次发送都分叉新会话：不采用，因为会话模式 A 明确要求同会话继续并携带完整既往成功历史。
- 渲染进程定时器直接轮询：不采用，因为重启恢复、幂等和退避属于主进程持久 JobManager。
- 提交/轮询期间把批处理用量写入 `ai_usage_record`：不采用，因为批处理 token 记录在 `batch_session_message.stats` 上；只有普通一次性压缩路径可能写用量记录。
- 伪造本地流式 delta：不采用，因为 Batch API 没有流式；助手占位消息只收到一次结算结果。

## Acceptance criteria

- AC1 — 迁移 `0065` 增量创建五张批处理表、约束、索引和 file-ref 注册，并保留已有行。 (verification: unit — migration upgrade test)
- AC2 — 会话 CRUD、消息轮次顺序、附件引用和 DataApi 通知均有覆盖，且批处理轮次不触碰 `ai_usage_record`。 (verification: unit — BatchSessionService tests)
- AC3 — 提交幂等地持久化一个活跃请求，使用完整既往成功历史上传 JSONL，创建 input/output 文件角色，并调度延迟的 `batch.poll` 任务。 (verification: unit — BatchSubmitService tests)
- AC4 — 轮询映射远程状态、非强制时遵守 `next_poll_at`、瞬时失败退避且不进入终态，终态请求不再发起额外网络调用。 (verification: unit — BatchRequestService tests)
- AC5 — 完成时只解析匹配的 `custom_id`，对格式错误或不匹配输出失败，结算计数/用量/助手结果，并把产物下载为本地文件。 (verification: unit — BatchRequestService tests)
- AC6 — 上传前取消是本地取消；上传后取消调用传输；取消失败保持请求非终态并重新调度；恢复和间隔修改均校验。 (verification: unit — BatchRequestService tests)
- AC7 — 传输的多部分上传、bearer 认证、额外请求头、未知状态保留和截断的不可重试错误 body 均通过仅 mock fetch 的测试覆盖。 (verification: unit — transport tests)
- AC8 — 自动压缩使用快速模型解析链，每会话只写一行系统行，保留原始轮次，跳过已覆盖历史，失败时中止提交。 (verification: unit — compaction/history tests)
- AC9 — 渲染页面和轮询卡片暴露稳定 test id、倒计时/操作、事件驱动 refetch、附件、模型选择、结果且无流式 UI。 (verification: renderer — component/page tests)
- AC10 — 所有新增用户可见字符串在每种语言中翻译，且没有 `[to be translated]` 占位符。 (verification: locale audit)
- AC11 — 批处理轮次用量保持在 `batch_session_message.stats` 上；没有批处理传输路径写 `ai_usage_record`。 (verification: unit — compaction usage assertion and source review)
- AC12 — 测试和默认 mock 中，显式批处理传输/压缩路径之外没有网络调用。 (verification: unit — mocked-fetch tests)

## Risks

远程 Batch API 可能演进字段名；传输逻辑集中在一个模块中，未知状态会刻意保留本地状态。格式错误的输出文件可能使请求以失败结束，即使远程 batch 已完成，因此错误结果和产物下载是恢复面。压缩质量依赖快速模型可用性和上下文估算；强制压缩是显式操作，失败会在服务商提交前中止。附件提取按设计是尽力而为，只记录省略说明而不会失败轮次。长时间任务依赖 JobManager 持久化；启动扫描只能重新调度持久化为非终态的请求，因此按迁移约束，外部删除请求行会留下孤儿消息。
