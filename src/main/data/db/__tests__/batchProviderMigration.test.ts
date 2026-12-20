import { setupTestDatabase } from '@test-helpers/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { applyMigrations } from '@data/db/applyMigrations'
import { batchProviderTable } from '@data/db/schemas/batchProvider'
import { topicTable } from '@data/db/schemas/topic'

const NOW = 1700000000000

describe('0064 batch provider migration', () => {
  const dbh = setupTestDatabase({ beforeMigration: '0063_complete_baron_strucker' })

  it('is additive and preserves existing rows', () => {
    dbh.sqlite
      .prepare(
        'INSERT INTO topic (id, name, order_key, last_activity_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('existing-topic', 'Existing topic', 'a0', NOW, NOW, NOW)

    expect(
      dbh.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'batch_provider'").get()
    ).toBeUndefined()

    applyMigrations(dbh.db, 'migrations/sqlite-drizzle')

    expect(dbh.db.select().from(topicTable).where(eq(topicTable.id, 'existing-topic')).get()?.name).toBe(
      'Existing topic'
    )
    expect(dbh.db.select().from(batchProviderTable).all()).toEqual([])
    expect(dbh.sqlite.pragma('foreign_key_check')).toEqual([])

    const insertRow = (overrides: Record<string, unknown>) => {
      const row = {
        id: 'row-1',
        type: 'openai',
        name: 'OpenAI',
        api_keys: '[]',
        settings: '{"baseUrl":"https://api.openai.com/v1"}',
        is_enabled: 0,
        is_builtin: 0,
        order_key: 'a0',
        created_at: NOW,
        updated_at: NOW,
        ...overrides
      }
      dbh.sqlite
        .prepare(
          `INSERT INTO batch_provider (id, type, name, api_keys, settings, is_enabled, is_builtin, order_key, created_at, updated_at)
      VALUES (@id, @type, @name, @api_keys, @settings, @is_enabled, @is_builtin, @order_key, @created_at, @updated_at)`
        )
        .run(row)
    }

    insertRow({})
    expect(dbh.db.select().from(batchProviderTable).all()).toHaveLength(1)

    expect(() => insertRow({ id: 'row-2', name: 'openai', order_key: 'a1' })).toThrow(/UNIQUE constraint failed/)
    expect(() => insertRow({ id: 'row-3', type: 'other', name: 'Other', order_key: 'a2' })).toThrow(
      /CHECK constraint failed/
    )
    expect(() => insertRow({ id: 'row-4', name: 'Blank URL', settings: '{"baseUrl":"  "}', order_key: 'a3' })).toThrow(
      /CHECK constraint failed/
    )
  })
})
