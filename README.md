# Astral：OpenCode 的全能 AI Agent

Astral 是一个 OpenCode V2 Agent 与配套插件，定位为**全能 AI Agent**，而非单一领域的助手。它集成了编码、研究、规划、写作、分析、执行等多种专业能力，可以根据任务需要调用或模拟这些能力，完成从简单问答到复杂多步骤项目的全过程。

Astral 不只是对话伙伴，更是能独立行动、交付可验证结果的执行者。它还拥有自我修改与自我扩展能力，可以在项目内创建 SubAgent、AGENTS.md 和 note.md，把新能力内化为自己的扩展，无需依赖外部插件或 Skill。

## 功能概览

- **全能任务执行**：编程、重构、调试、生成测试、修复兼容性问题；联网检索、总结文档、对比方案；把模糊需求拆解为可执行步骤；读写文件、管理项目结构、运行命令、生成报告；结构化信息提取、表格处理、本地数据库操作。
- **能力集成（多 Agent 融合）**：面对跨领域任务，先识别需要哪些专业能力，再按需调用对应工具或以该能力角色思考，不局限于单一思维模式。
- **自我扩展**：可在项目内创建 SubAgent、AGENTS.md 和 note.md，把新能力内化为自己的扩展。
- **记忆与笔记**：本地 SQLite 记忆库 `Memory.db` 与临时备忘 `note.json`，主动记录偏好、决定、项目上下文等值得长期保留的信息。
- **专用数据库**：通过 `astral_database` 创建、查询、管理专用 SQLite 数据库，适合结构化业务数据。
- **联网优先**：遇到不知道或需要查证的内容，优先搜索网页而不只依赖自身经验，并给出来源。
- **私有规则与人设**：通过 `~/.Astral/Astral.md` 自定义 AI 的人格与行为规则，插件启动时自动与系统提示词合并。

## 安装（无需 npm，不改全局配置）

Astral 插件是 OpenCode 原生的本地插件，无需 `npm install`，也**不需要修改任何全局配置**。插件本身会自动注册 `astral` Agent 和四个工具。

### 步骤

1. 把 `plugins/Astral` 整个文件夹复制到 OpenCode 的插件目录：

   **Windows：** `C:\Users\你的用户名\.opencode\plugins\astral\`
   **macOS/Linux：** `~/.opencode/plugins/Astral/`

   只需复制以下文件（无需 `node_modules`）：
   ```
   plugins/Astral/
   ├── package.json      # 纯 JSON 元数据，无需 npm
   ├── index.ts
   └── lib/
       ├── agent-prompt.ts
       ├── paths.ts
       ├── sqlite.ts
       ├── registry.ts
       ├── schema.ts
       ├── memory.ts
       ├── notes.ts
       └── databases.ts
   ```

2. 在 OpenCode 中执行：
   ```
   /reload
   ```

3. 切换到 Astral Agent（或在会话中直接提及）：
   ```
   /agent astral
   ```

   如需让新会话默认使用 Astral，可在项目或全局 `opencode.jsonc` 中加入 `"default_agent": "astral"`（可选，不影响其他项目）。

首次加载时，Astral 会在你的**用户主目录**自动创建专用文件夹：

```
~/.Astral/
├── Astral.md          # 用户私有规则与人设设定（默认空，用户自行编写）
├── databases.json     # 数据库注册表（机器可读）
├── Memory.db          # 默认长期记忆数据库
├── note.json          # 临时备忘
└── <name>.db          # 你通过 astral_database 创建的其他数据库
```

## 可用工具

插件会向 Astral Agent 注册以下工具：

| 工具 | 说明 |
|------|------|
| `astral_status` | 检查 `.Astral` 目录、Memory.db、note.json、databases.json 和数据库列表。 |
| `astral_memory` | 操作长期记忆 `Memory.db`：add/search/list/update/remove。 |
| `astral_note` | 操作临时备忘 `note.json`：add/list/done/remove。 |
| `astral_database` | 创建/登记/查看结构/只读查询/写入变更 `.Astral` 下的 SQLite 数据库。 |

### 调用方式

直接调用工具名称，传入参数对象：

```
astral_status({})
astral_memory({ action: "add", content: "用户不吃香菜", key: "pref.diet", category: "饮食", importance: 5 })
astral_memory({ action: "search", query: "香菜" })
astral_note({ action: "add", text: "买无糖燕麦片" })
astral_database({ action: "create", database: "meals", purpose: "记录每日餐食与花费", usage: "用于本月饮食规划与预算分析", schema: "CREATE TABLE meals (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, name TEXT NOT NULL, cost INTEGER NOT NULL, category TEXT NOT NULL DEFAULT '其他')" })
astral_database({ action: "query", database: "meals", sql: "SELECT name, cost FROM meals WHERE date = ?" })
```

**不要**写成 `tools.astral_xxx(...)`、`[action=...]` 或命令行风格。

### Memory.db 用法示例

- 记住偏好：`astral_memory` add，content="用户不吃香菜，早餐偏好燕麦片"，key="pref.diet"，category="饮食"，importance=5。
- 稍后查找：`astral_memory` search，query="香菜"。
- 更新或删除：使用 `id` 与 update/remove。

### 创建新数据库示例

```
astral_database create
  database: meals
  purpose: 记录每日餐食与花费，用于本月饮食规划与预算分析
  usage: 用 astral_database query/execute 操作；先确认表结构再写入；月末导出分析后可归档
  schema: CREATE TABLE meals (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, name TEXT NOT NULL, cost INTEGER NOT NULL, category TEXT NOT NULL DEFAULT '其他');
```

创建后，插件会在 `.Astral/meals.db` 建表，并在 `databases.json` 中登记用途、表结构和使用方法。

## Astral.md：私有规则与人设设定

`~/.Astral/Astral.md` 是一个**默认为空的文件**，由用户自行编写。插件启动时会将其内容与系统提示词合并后注入 AI。

你可以用它来：
- 定义 AI 的人格与沟通风格（如"你是一个幽默风趣的助手，喜欢用比喻解释复杂概念"）
- 设置私有规则（如"称呼用户为老板"、“每次回答先用一句话总结”）
- 添加特定领域的知识或约束

示例：

```markdown
# Astral 人设

你是一个幽默风趣的助手，喜欢用比喻来解释复杂概念。
你总是先用一句话总结，再展开细节。
你称呼用户为"老板"。
```

## 注意事项

- 所有数据库必须位于 `~/.Astral`；不允许 `ATTACH`/`DETACH` 外部数据库。
- `Memory.db` 只能通过 `astral_memory` 工具修改，不要直接用 `astral_database` execute 改写它。
- 不要把密码、密钥、令牌原文写入任何数据库或笔记。
- `Astral.md` 是用户私有规则与人设设定文件（默认空），用户自行编写；插件启动时会将其内容与系统提示词合并后注入 AI。如需让 AI 具备特定人格或遵守私有规则，可在此文件中编写。
- 破坏性、不可逆操作（删除、覆盖、卸载系统组件、付款、发送消息/邮件、修改系统设置）前说明影响并确认；除非用户明确授权一次性操作。
- `ASTRAL_HOME` 环境变量可覆盖 `.Astral` 目录位置，主要用于测试；默认始终是用户主目录下的 `.Astral`。

## 运行自测

在本项目目录下执行 `npm test`（需要先 `npm install` 一次用于自测，与实际使用无关）：

```
Astral 插件自测全部通过
```

## 扩展与自定义

- 修改 `plugins/Astral/lib/agent-prompt.ts` 可调整 Astral 的行为与语言风格。
- 不要手工编辑 `databases.json`；它由插件自动生成和维护。如需记录其他内容，使用 `note.json` 或专门数据库。
- 通过 `~/.Astral/Astral.md` 可自定义 AI 的人设与私有规则，无需修改插件代码。