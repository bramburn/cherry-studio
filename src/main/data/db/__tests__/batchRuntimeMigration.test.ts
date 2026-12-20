import { setupTestDatabase } from '@test-helpers/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { applyMigrations } from '@data/db/applyMigrations'
import { batchRequestTable, batchSessionMessageTable, batchSessionTable } from '@data/db/schemas/batch'
import { topicTable } from '@data/db/schemas/topic'

const NOW = 1700000000000

describe('0065 batch conversation runtime migration', () => {
  const dbh = setupTestDatabase({ beforeMigration: '0064_lovely_cammi' })

  it('is additive, preserves data and enforces runtime constraints', () => {
    dbh.sqlite
      .prepare(
        'INSERT INTO topic (id, name, order_key, last_activity_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('existing-topic', 'Existing topic', 'a0', NOW, NOW, NOW)

    expect(
      dbh.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'batch_session'").get()
    ).toBeUndefined()

    applyMigrations(dbh.db, 'migrations/sqlite-drizzle')

    expect(dbh.db.select().from(topicTable).where(eq(topicTable.id, 'existing-topic')).get()?.name).toBe(
      'Existing topic'
    )
    expect(dbh.db.select().from(batchSessionTable).all()).toEqual([])
    expect(dbh.db.select().from(batchRequestTable).all()).toEqual([])
    expect(dbh.sqlite.pragma('foreign_key_check')).toEqual([])

    dbh.sqlite
      .prepare(
        `INSERT INTO batch_provider (id, type, name, api_keys, settings, is_enabled, is_builtin, order_key, created_at, updated_at)
 VALUES (?, 'custom', 'Provider', '[]', ?, 1, 0, 'a0', ?, ?)`
      )
      .run('provider-1', JSON.stringify({ baseUrl: 'https://example.test/v1' }), NOW, NOW)

    dbh.db
      .insert(batchSessionTable)
      .values({
        id: 'session-1',
        name: 'Session',
        batchProviderId: 'provider-1',
        orderKey: 'a0',
        endpoint: '/v1/chat/completions',
        createdAt: NOW,
        updatedAt: NOW,
        lastActivityAt: NOW
      })
      .run()

    dbh.db
      .insert(batchSessionMessageTable)
      .values({
        id: 'message-1',
        sessionId: 'session-1',
        turnIndex: 0,
        role: 'user',
        data: { parts: [{ type: 'text', text: 'hello' }] },
        searchableText: 'hello',
        status: 'success',
        createdAt: NOW,
        updatedAt: NOW
      })
      .run()

    expect(() =>
      dbh.db
        .insert(batchSessionMessageTable)
        .values({
          id: 'message-2',
          sessionId: 'session-1',
          turnIndex: 0,
          role: 'user',
          data: { parts: [{ type: 'text', text: 'duplicate' }] },
          searchableText: 'duplicate',
          status: 'success',
          createdAt: NOW,
          updatedAt: NOW
        })
        .run()
    ).toThrow(/UNIQUE constraint failed/)

    expect(() =>
      dbh.db
        .insert(batchSessionTable)
        .values({
          id: 'session-bad-endpoint',
          name: 'Bad',
          batchProviderId: 'provider-1',
          orderKey: 'a0',
          endpoint: 'v1/chat',
          createdAt: NOW,
          updatedAt: NOW,
          lastActivityAt: NOW
        })
        .run()
    ).toThrow(/CHECK constraint failed/)

    expect(() =>
      dbh.db
        .insert(batchRequestTable)
        .values({
          id: 'request-bad-poll',
          sessionId: 'session-1',
          userMessageId: 'message-1',
          batchProviderId: 'provider-1',
          status: 'draft',
          endpoint: '/v1/chat/completions',
          completionWindow: '24h',
          pollIntervalMs: 1_000,
          createdAt: NOW,
          updatedAt: NOW
        })
        .run()
    ).toThrow(/CHECK constraint failed/)
  })
})
