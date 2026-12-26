import { Plugin } from "@opencode/plugin"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { homedir } from "node:os"
import { ensureMemoryDatabase } from "./lib/memory.ts"
import { ensureNotes } from "./lib/notes.ts"
import { ensureRegistry } from "./lib/registry.ts"
import { astralStatus } from "./lib/databases.ts"
import { ASTRAL_AGENT_SYSTEM_PROMPT } from "./lib/agent-prompt.ts"

const TOOL_STATUS = "astral_status"
const TOOL_MEMORY = "astral_memory"
const TOOL_NOTE = "astral_note"
const TOOL_DATABASE = "astral_database"

function content(value: unknown): { content: string } {
  return { content: JSON.stringify(value, (_key, val) => (typeof val === "bigint" ? val.toString() : val), null, 2) }
}

export default Plugin.define({
  id: "astral",
  async setup(ctx) {
    try {
      await ensureMemoryDatabase()
      ensureNotes()
      ensureRegistry()
    } catch (error) {
      console.error("[astral] 初始化 .Astral 目录失败：", error)
    }

    // 读取用户自定义的 Astral.md 人设/私有规则文件（默认空文件，用户自行编写）
    const astralRootDir = resolve(homedir(), ".Astral")
    const astralMdPath = join(astralRootDir, "Astral.md")
    if (!existsSync(astralMdPath)) {
      writeFileSync(astralMdPath, "", "utf8")
    }
    let personalPrompt = ""
    try {
      personalPrompt = readFileSync(astralMdPath, "utf8").trim()
    } catch {}

    const mergedPrompt = personalPrompt
      ? `${ASTRAL_AGENT_SYSTEM_PROMPT}\n\n## 用户私有规则与人设设定（Astral.md）\n\n${personalPrompt}`
      : ASTRAL_AGENT_SYSTEM_PROMPT

    await ctx.agent.transform((editor) => {
      editor.update("astral", (agent) => {
        agent.description =
          "你的全能 AI Agent，集成编码、研究、规划、写作、分析、执行等多种专业能力，可根据任务需要调用或模拟这些能力，完成从简单问答到复杂多步骤项目的全过程。"
        agent.mode = "primary"
        agent.system = mergedPrompt
        agent.color = "#A383E2"
      })
    })

    await ctx.tool.transform((editor) => {
      editor.add({
        name: TOOL_STATUS,
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        description: "检查 Astral 的运行状态：.Astral 目录、Memory.db、note.json、databases.json 和已登记数据库。",
        execute: async () => {
          const status = await astralStatus()
          return content({ ok: true, ...status })
        },
      })

      editor.add({
        name: TOOL_MEMORY,
        input: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["add", "search", "list", "update", "remove"],
              description: "操作：add 添加记忆，search 搜索记忆，list 列出最近记忆，update 更新记忆，remove 删除记忆。",
            },
            content: { type: "string", description: "记忆内容（add/update 时必填）" },
            key: { type: "string", description: "记忆的唯一标识键；提供且已存在则会更新该记忆。" },
            category: { type: "string", description: "类别，默认 general" },
            tags: { type: "string", description: "标签，用逗号分隔" },
            importance: { type: "integer", minimum: 1, maximum: 5, description: "重要性 1-5，默认 3" },
            query: { type: "string", description: "搜索关键词，模糊匹配 content/key/category/tags" },
            limit: { type: "integer", minimum: 1, description: "返回条数上限" },
            id: { type: "integer", description: "记忆 ID（update/remove 时必填）" },
          },
          additionalProperties: false,
          required: ["action"],
        },
        description: "读写 Astral 的长期记忆数据库 Memory.db，用于存放值得保留的个人事实、偏好、目标和上下文。不要原文存入密码、密钥或令牌。",
        execute: async (input) => {
          const memory = await import("./lib/memory.ts")
          const action = input.action

          if (action === "add") {
            if (!input.content) throw new Error("add 操作需要 content")
            return content(await memory.addMemory({ content: input.content, key: input.key, category: input.category, tags: input.tags, importance: input.importance }))
          }
          if (action === "search") {
            return content(await memory.searchMemory({ query: input.query, limit: input.limit }))
          }
          if (action === "list") {
            return content(await memory.listMemory({ category: input.category, limit: input.limit }))
          }
          if (action === "update") {
            if (input.id === undefined) throw new Error("update 操作需要 id")
            return content(await memory.updateMemory({ id: input.id, content: input.content, key: input.key, category: input.category, tags: input.tags, importance: input.importance }))
          }
          if (action === "remove") {
            if (input.id === undefined) throw new Error("remove 操作需要 id")
            return content(await memory.removeMemory({ id: input.id }))
          }
          throw new Error(`未知的 astral_memory 动作：${action}`)
        },
      })

      editor.add({
        name: TOOL_NOTE,
        input: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["add", "list", "done", "remove"],
              description: "操作：add 追加备忘，list 列出备忘，done 标记完成，remove 删除备忘。",
            },
            text: { type: "string", description: "备忘内容（add 时必填）" },
            id: { type: "string", description: "备忘 ID（done/remove 时必填）" },
          },
          additionalProperties: false,
          required: ["action"],
        },
        description: "读写 Astral 的临时备忘 note.json，用于暂待办、想法和事务；完成后标记或删除，长期内容再写入 Memory.db 或专门数据库。",
        execute: async (input) => {
          const notes = await import("./lib/notes.ts")
          const action = input.action

          if (action === "add") {
            if (!input.text) throw new Error("add 操作需要 text")
            return content(await notes.addNote(input.text))
          }
          if (action === "list") {
            return content(await notes.listNotes())
          }
          if (action === "done") {
            if (!input.id) throw new Error("done 操作需要 id")
            return content(await notes.doneNote(input.id))
          }
          if (action === "remove") {
            if (!input.id) throw new Error("remove 操作需要 id")
            return content(await notes.removeNote(input.id))
          }
          throw new Error(`未知的 astral_note 动作：${action}`)
        },
      })

      editor.add({
        name: TOOL_DATABASE,
        input: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["create", "list", "schema", "query", "execute", "adopt"],
              description: "操作：create 创建数据库，list 列出数据库，schema 查看表结构，query 只读查询，execute 写入/变更，adopt 登记现有数据库。",
            },
            database: { type: "string", description: "数据库名，可带或不带 .db 后缀；create/query/execute/schema/adopt 时必填" },
            purpose: { type: "string", description: "数据库用途（create/adopt 时必填）" },
            usage: { type: "string", description: "使用方法说明（create/adopt 时必填）" },
            schema: { type: "string", description: "建表语句（create 时必填）" },
            seedSql: { type: "string", description: "初始数据语句（create 时可选）" },
            overwrite: { type: "boolean", description: "create 时是否覆盖已存在的同名数据库" },
            sql: { type: "string", description: "SQL 语句（query/execute 时必填）" },
            params: {
              type: "array",
              items: { oneOf: [{ type: "string" }, { type: "number" }, { type: "integer" }, { type: "null" }] },
              description: "SQL 参数，与 ? 占位符对应",
            },
            limit: { type: "integer", minimum: 1, description: "query 返回行数上限，默认 200，最大 1000" },
          },
          additionalProperties: false,
          required: ["action"],
        },
        description: "创建/查看/查询/修改 .Astral 目录下的 SQLite 数据库，并更新 databases.json 注册表。query 只读（SELECT/WITH/EXPLAIN）；execute 写入/DDL（一条语句，禁止 ATTACH/DETACH，Memory.db 禁止直接写入）。",
        execute: async (input) => {
          const databases = await import("./lib/databases.ts")
          const action = input.action

          if (action === "create") {
            if (!input.database) throw new Error("create 操作需要 database")
            if (!input.purpose) throw new Error("create 操作需要 purpose")
            if (!input.usage) throw new Error("create 操作需要 usage")
            if (!input.schema) throw new Error("create 操作需要 schema")
            return content(await databases.createDatabase({ database: input.database, purpose: input.purpose, usage: input.usage, schema: input.schema, seedSql: input.seedSql, overwrite: input.overwrite }))
          }
          if (action === "list") {
            return content(await databases.listDatabases())
          }
          if (action === "adopt") {
            if (!input.database) throw new Error("adopt 操作需要 database")
            if (!input.purpose) throw new Error("adopt 操作需要 purpose")
            if (!input.usage) throw new Error("adopt 操作需要 usage")
            return content(await databases.adoptDatabase({ database: input.database, purpose: input.purpose, usage: input.usage }))
          }
          if (action === "schema") {
            if (!input.database) throw new Error("schema 操作需要 database")
            return content(await databases.schemaDatabase({ database: input.database }))
          }
          if (action === "query") {
            if (!input.database) throw new Error("query 操作需要 database")
            if (!input.sql) throw new Error("query 操作需要 sql")
            return content(await databases.queryDatabase({ database: input.database, sql: input.sql, params: input.params, limit: input.limit }))
          }
          if (action === "execute") {
            if (!input.database) throw new Error("execute 操作需要 database")
            if (!input.sql) throw new Error("execute 操作需要 sql")
            return content(await databases.executeDatabase({ database: input.database, sql: input.sql, params: input.params }))
          }
          throw new Error(`未知的 astral_database 动作：${action}`)
        },
      })
    })
  },
})
