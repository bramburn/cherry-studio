import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { setupTestDatabase } from '@test-helpers/db'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { batchProviderTable } from '@data/db/schemas/batchProvider'
import { ErrorCode } from '@shared/data/api/errors'
import type { ApiKeyEntry } from '@shared/data/types/provider'

const { notifyDataApiDataChangeMock } = vi.hoisted(() => ({ notifyDataApiDataChangeMock: vi.fn() }))
vi.mock('@data/dataApiDataChange', () => ({ notifyDataApiDataChange: notifyDataApiDataChangeMock }))

import { batchProviderService } from '../BatchProviderService'

describe('BatchProviderService', () => {
  const dbh = setupTestDatabase()

  beforeEach(() => {
    notifyDataApiDataChangeMock.mockClear()
  })

  function makeKey(overrides: Partial<ApiKeyEntry> = {}): ApiKeyEntry {
    return {
      id: `key-${Math.random().toString(36).slice(2)}`,
      key: `sk-${Math.random().toString(36).slice(2)}`,
      isEnabled: true,
      ...overrides
    }
  }

  describe('ensureBuiltin', () => {
    it('seeds a disabled built-in OpenAI provider once and is idempotent', () => {
      batchProviderService.ensureBuiltin()
      batchProviderService.ensureBuiltin()
      batchProviderService.list()

      const rows = dbh.db.select().from(batchProviderTable).all()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        type: 'openai',
        name: 'OpenAI',
        isBuiltin: true,
        isEnabled: false,
        settings: expect.objectContaining({ baseUrl: 'https://api.openai.com/v1' })
      })
    })

    it('list returns the built-in row and custom rows in order', () => {
      const custom = batchProviderService.create({
        type: 'custom',
        name: 'Acme Batch',
        settings: { baseUrl: 'https://batch.acme.test/v1' }
      })

      const list = batchProviderService.list()
      expect(list.map((p) => p.isBuiltin)).toEqual([true, false])
      expect(list[1].id).toBe(custom.id)
      expect(list.filter((p) => p.isEnabled)).toHaveLength(0)
    })

    it('filters by enabled state', () => {
      const custom = batchProviderService.create({
        type: 'custom',
        name: 'Enabled Batch',
        settings: { baseUrl: 'https://enabled.test/v1' },
        isEnabled: true
      })

      expect(batchProviderService.list({ enabled: true }).map((p) => p.id)).toEqual([custom.id])
      expect(batchProviderService.list({ enabled: false })).toHaveLength(1)
    })
  })

  describe('create', () => {
    it('rejects type openai from callers', () => {
      expect(() =>
        batchProviderService.create({
          type: 'openai',
          name: 'My own OpenAI',
          settings: { baseUrl: 'https://api.openai.com/v1' }
        })
      ).toThrowError(expect.objectContaining({ code: ErrorCode.INVALID_OPERATION }))
    })

    it('rejects duplicate names case-insensitively', () => {
      batchProviderService.create({
        type: 'custom',
        name: 'Acme Batch',
        settings: { baseUrl: 'https://acme.test/v1' }
      })

      let err: unknown
      try {
        batchProviderService.create({
          type: 'custom',
          name: 'acme batch',
          settings: { baseUrl: 'https://other.test/v1' }
        })
      } catch (error) {
        err = error
      }
      expect(err).toMatchObject({ code: ErrorCode.CONFLICT })
    })

    it('rejects an invalid base URL', () => {
      expect(() =>
        batchProviderService.create({
          type: 'custom',
          name: 'Bad URL',
          settings: { baseUrl: 'ftp://example.com' }
        })
      ).toThrow()
    })

    it('persists optional settings and API keys', () => {
      const key = makeKey({ key: 'sk-abc' })
      const created = batchProviderService.create({
        type: 'custom',
        name: 'Full Batch',
        apiKeys: [key],
        settings: {
          baseUrl: 'https://full.test/v1',
          batchesPath: '/custom/batches',
          filesPath: '/custom/files',
          defaultCompletionWindow: '24h',
          timeout: 30000,
          pollIntervalMs: 2000,
          extraHeaders: { 'X-Foo': 'bar' },
          notes: 'hello'
        }
      })

      expect(created).toMatchObject({
        type: 'custom',
        isBuiltin: false,
        isEnabled: false,
        apiKeys: [key],
        settings: expect.objectContaining({
          batchesPath: '/custom/batches',
          filesPath: '/custom/files',
          timeout: 30000,
          pollIntervalMs: 2000,
          extraHeaders: { 'X-Foo': 'bar' },
          notes: 'hello'
        })
      })
      expect(notifyDataApiDataChangeMock).toHaveBeenCalledWith([
        { endpoint: '/batch-providers', kind: 'membership', entityIds: [created.id] }
      ])
    })
  })

  describe('update', () => {
    it(' merges settings patches and removes keys on null', () => {
      const created = batchProviderService.create({
        type: 'custom',
        name: 'Patch Me',
        settings: {
          baseUrl: 'https://patch.test/v1',
          batchesPath: '/batches',
          timeout: 1000,
          extraHeaders: { A: '1', B: '2' }
        }
      })

      const updated = batchProviderService.update(created.id, {
        settings: {
          batchesPath: '/v2/batches',
          timeout: 5000,
          extraHeaders: { A: '1', B: null }
        }
      })

      expect(updated.settings).toMatchObject({
        baseUrl: 'https://patch.test/v1',
        batchesPath: '/v2/batches',
        timeout: 5000,
        extraHeaders: { A: '1' }
      })

      const removed = batchProviderService.update(created.id, {
        settings: { timeout: null, extraHeaders: null }
      })
      expect(removed.settings.timeout).toBeUndefined()
      expect(removed.settings.extraHeaders).toBeUndefined()
      expect(removed.settings.batchesPath).toBe('/v2/batches')
    })

    it('rejects a blank baseUrl patch', () => {
      const created = batchProviderService.create({
        type: 'custom',
        name: 'Blank URL',
        settings: { baseUrl: 'https://blank.test/v1' }
      })
      expect(() => batchProviderService.update(created.id, { settings: { baseUrl: '   ' } })).toThrow()
      expect(batchProviderService.get(created.id).settings.baseUrl).toBe('https://blank.test/v1')
    })

    it('edits and disables the built-in provider', () => {
      const builtin = batchProviderService.list()[0]
      const updated = batchProviderService.update(builtin.id, {
        name: 'OpenAI Batch',
        isEnabled: true,
        settings: { baseUrl: 'https://proxy.example/v1' }
      })
      expect(updated).toMatchObject({ name: 'OpenAI Batch', isEnabled: true, isBuiltin: true })
      expect(updated.settings.baseUrl).toBe('https://proxy.example/v1')
    })

    it('rejects renaming to another provider name', () => {
      batchProviderService.create({
        type: 'custom',
        name: 'First',
        settings: { baseUrl: 'https://first.test/v1' }
      })
      const second = batchProviderService.create({
        type: 'custom',
        name: 'Second',
        settings: { baseUrl: 'https://second.test/v1' }
      })
      expect(() => batchProviderService.update(second.id, { name: 'first' })).toThrowError(
        expect.objectContaining({ code: ErrorCode.CONFLICT })
      )
    })

    it('returns NOT_FOUND for a missing provider', () => {
      expect(() => batchProviderService.update('missing', { name: 'X' })).toThrowError(
        expect.objectContaining({ code: ErrorCode.NOT_FOUND })
      )
    })
  })

  describe('remove', () => {
    it('rejects deleting the built-in provider', () => {
      const builtin = batchProviderService.list()[0]
      expect(() => batchProviderService.remove(builtin.id)).toThrowError(
        expect.objectContaining({ code: ErrorCode.INVALID_OPERATION })
      )
      expect(batchProviderService.get(builtin.id)).toBeDefined()
    })

    it('deletes a custom provider', () => {
      const custom = batchProviderService.create({
        type: 'custom',
        name: 'Delete Me',
        settings: { baseUrl: 'https://delete.test/v1' }
      })
      batchProviderService.remove(custom.id)
      expect(dbh.db.select().from(batchProviderTable).where(eq(batchProviderTable.id, custom.id)).all()).toEqual([])
    })
  })

  describe('api keys', () => {
    it('adds, lists, updates, replaces, and deletes keys returning the parent', () => {
      const provider = batchProviderService.create({
        type: 'custom',
        name: 'Keys Batch',
        settings: { baseUrl: 'https://keys.test/v1' }
      })

      const afterAdd = batchProviderService.addApiKey(provider.id, ' sk-one ', 'Primary')
      expect(afterAdd.id).toBe(provider.id)
      expect(afterAdd.apiKeys).toHaveLength(1)
      expect(afterAdd.apiKeys[0]).toMatchObject({ key: 'sk-one', label: 'Primary', isEnabled: true })

      const duplicateAdd = batchProviderService.addApiKey(provider.id, 'sk-one')
      expect(duplicateAdd.apiKeys).toHaveLength(1)

      const keyId = afterAdd.apiKeys[0].id
      const afterUpdate = batchProviderService.updateApiKey(provider.id, keyId, { label: 'Renamed', isEnabled: false })
      expect(afterUpdate.apiKeys[0]).toMatchObject({ id: keyId, key: 'sk-one', label: 'Renamed', isEnabled: false })
      expect(batchProviderService.getApiKeys(provider.id, { enabled: true })).toEqual([])

      const replacement = makeKey({ key: 'sk-two' })
      const afterReplace = batchProviderService.replaceApiKeys(provider.id, [replacement])
      expect(afterReplace.apiKeys).toEqual([replacement])

      const afterDelete = batchProviderService.deleteApiKey(provider.id, replacement.id)
      expect(afterDelete.apiKeys).toEqual([])
    })

    it('rejects missing key operations with NOT_FOUND', () => {
      const provider = batchProviderService.create({
        type: 'custom',
        name: 'No Keys',
        settings: { baseUrl: 'https://nokeys.test/v1' }
      })
      expect(() => batchProviderService.updateApiKey(provider.id, 'missing', { label: 'x' })).toThrowError(
        expect.objectContaining({ code: ErrorCode.NOT_FOUND })
      )
      expect(() => batchProviderService.deleteApiKey(provider.id, 'missing')).toThrowError(
        expect.objectContaining({ code: ErrorCode.NOT_FOUND })
      )
    })
  })

  describe('ordering', () => {
    it('moves and reorders providers via order keys', () => {
      const a = batchProviderService.create({
        type: 'custom',
        name: 'Order A',
        settings: { baseUrl: 'https://a.test/v1' }
      })
      const b = batchProviderService.create({
        type: 'custom',
        name: 'Order B',
        settings: { baseUrl: 'https://b.test/v1' }
      })

      batchProviderService.move(a.id, { before: b.id })
      let ids = batchProviderService.list().map((p) => p.id)
      expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id))

      batchProviderService.reorder([{ id: a.id, anchor: { position: 'last' } }])
      ids = batchProviderService.list().map((p) => p.id)
      expect(ids[ids.length - 1]).toBe(a.id)
    })
  })

  describe('database constraints', () => {
    it('rejects invalid type, blank name, blank baseUrl, and duplicate names', () => {
      const baseRow: typeof batchProviderTable.$inferInsert = {
        id: 'constraint-1',
        type: 'openai',
        name: 'OpenAI',
        apiKeys: [],
        settings: { baseUrl: 'https://api.openai.com/v1' },
        isEnabled: false,
        isBuiltin: false,
        orderKey: 'a0',
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
      batchProviderService.ensureBuiltin()

      expect(() =>
        dbh.db
          .insert(batchProviderTable)
          .values({ ...baseRow, id: 'bad-type', type: 'invalid' as never })
          .run()
      ).toThrow(/CHECK constraint failed/)
      expect(() =>
        dbh.db
          .insert(batchProviderTable)
          .values({ ...baseRow, id: 'blank-name', name: '   ' })
          .run()
      ).toThrow(/CHECK constraint failed/)
      expect(() =>
        dbh.db
          .insert(batchProviderTable)
          .values({ ...baseRow, id: 'blank-url', settings: { baseUrl: '  ' } as never })
          .run()
      ).toThrow(/CHECK constraint failed/)
      expect(() =>
        dbh.db
          .insert(batchProviderTable)
          .values({ ...baseRow, id: 'dup-name', name: 'openai', orderKey: 'a1' })
          .run()
      ).toThrow(/UNIQUE constraint failed/)
    })
  })

  describe('no network access', () => {
    it('keeps the configuration layer free of network calls', () => {
      const files = [
        'src/main/data/services/BatchProviderService.ts',
        'src/renderer/hooks/useBatchProvider.ts',
        'src/renderer/pages/settings/BatchProviderSettings/BatchProviderSettingsPage.tsx',
        'src/renderer/pages/settings/BatchProviderSettings/components/BatchProviderEditor.tsx',
        'src/renderer/pages/settings/BatchProviderSettings/components/BatchProviderList.tsx'
      ]
      for (const file of files) {
        const src = readFileSync(resolve(file), 'utf8')
        expect(src, file).not.toMatch(/\b(fetch|axios|undici|net\.request|https?\.request)\s*\(/)
        expect(src, file).not.toMatch(/\bfrom ['"](axios|undici|node:https?|node:net)['"]/)
      }
    })
  })
})
