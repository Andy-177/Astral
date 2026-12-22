import { openDatabase } from "./sqlite.ts"
import type { TableInfo } from "./registry.ts"

export async function readTables(path: string): Promise<TableInfo[]> {
  const db = await openDatabase(path)
  try {
    const items = db.prepare(
      `SELECT name, type FROM sqlite_master
       WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'
       ORDER BY name`,
    ).all() as Array<{ name: string; type: string }>

    const tables: TableInfo[] = []
    for (const item of items) {
      const quoted = `"${item.name.replaceAll(/"/g, '""')}"`
      const columns = db.prepare(`PRAGMA table_info(${quoted})`).all() as Array<{
        cid: number
        name: string
        type: string
        notnull: number
        dflt_value: unknown
        pk: number
      }>

      tables.push({
        name: item.name,
        type: item.type === "view" ? "view" : "table",
        columns: columns.map((column) => ({
          name: column.name,
          type: column.type,
          notNull: column.notnull === 1,
          primaryKey: column.pk === 1,
        })),
      })
    }

    return tables
  } finally {
    db.close()
  }
}
