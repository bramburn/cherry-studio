import { randomUUID } from 'node:crypto'

import { setupTestDatabase } from '@test-helpers/db'
import { MockApplicationUtils } from '@test-mocks/main/application'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fileEntryTable } from '@data/db/schemas/file'
import { materializeParts } from '@main/ai/batch/BatchAttachmentMaterializer'
import { batchCompactionService } from '@main/ai/batch/BatchCompactionService'
import { batchHistoryBuilder } from '@main/ai/batch/BatchHistoryBuilder'
import { BatchInputBuilder } from '@main/ai/batch/BatchInputBuilder'
import { BatchOutputParseError, parseBatchOutputJsonl } from '@main/ai/batch/BatchOutputParser'
import { mapRemoteStatus, openaiBatchTransport } from '@main/ai/batch/transports/openaiBatchTransport'
import { BatchTransportError } from '@main/ai/batch/transports/types'

import { batchProviderService } from '../BatchProviderService'
import { batchSessionService } from '../BatchSessionService'
import { modelService } from '../ModelService'

const { notifyDataApiDataChangeMock } = vi.hoisted(() => ({ notifyDataApiDataChangeMock: vi.fn() }))
vi.mock('@data/dataApiDataChange', () => ({ notifyDataApiDataChange: notifyDataApiDataChangeMock }))

function buildProvider() {
  return batchProviderService.create({
    type: 'custom',
    name: `History Provider ${randomUUID()}`,
    apiKeys: [{ id: 'key', key: 'sk-secret', isEnabled: true }],
    settings: { baseUrl: 'https://batch.test/v1' },
    isEnabled: true
  })
}

function insertPair(
  dbh: ReturnType<typeof setupTestDatabase>,
  params: {
    sessionId: string
    providerId: string
    userText: string
    assistantContent: string
    success: boolean
    requestId?: string
    assistantId?: string
    assistantTurn: number
    userMessageId: string
  }
) {
  const requestId = params.requestId ?? randomUUID()
  const assistantId = params.assistantId ?? randomUUID()
  const now = Date.now()
  dbh.sqlite
    .prepare(
      `INSERT INTO batch_request (id, session_id, user_message_id, assistant_message_id, batch_provider_id, remote_batch_id, status, endpoint, completion_window, poll_interval_ms, idempotency_key, error, created_at, updated_at, completed_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, '/v1/chat/completions', '24h', 15000, ?, ?, ?, ?, ?)`
    )
    .run(
      requestId,
      params.sessionId,
      params.userMessageId,
      params.providerId,
      params.success ? 'remote-batch' : 'remote-failed',
      params.success ? 'completed' : 'failed',
      `pair-${requestId}`,
      params.success ? null : JSON.stringify({ code: 'failed', message: 'nope' }),
      now,
      now,
      now
    )
  dbh.sqlite
    .prepare(
      `INSERT INTO batch_session_message (id, session_id, turn_index, role, data, searchable_text, status, request_id, created_at, updated_at)
       VALUES (?, ?, ?, 'assistant', ?, '', ?, ?, ?, ?)`
    )
    .run(
      assistantId,
      params.sessionId,
      params.assistantTurn,
      JSON.stringify({
        parts: [
          params.success
            ? { type: 'batch-result', requestId, status: 'completed', content: params.assistantContent }
            : { type: 'batch-result', requestId, status: 'failed', errorMessage: 'failed' }
        ]
      }),
      params.success ? 'success' : 'error',
      requestId,
      now,
      now
    )
  dbh.sqlite.prepare('UPDATE batch_request SET assistant_message_id = ? WHERE id = ?').run(assistantId, requestId)
  return { requestId, assistantId }
}

describe('BatchHistoryBuilder and compaction', () => {
  const dbh = setupTestDatabase()
  let providerId = ''

  beforeEach(() => {
    MockApplicationUtils.resetServices()
    providerId = buildProvider().id
  })

  function sessionWithHistory(options: { compaction?: boolean } = {}) {
    const session = batchSessionService.create({
      batchProviderId: providerId,
      name: 'History',
      modelId: 'test-model',
      settings: { systemPrompt: 'Be brief' }
    })
    const user1 = batchSessionService.createMessage(session.id, { parts: [{ type: 'text', text: 'q1' }] })
    const pair1 = insertPair(dbh, {
      sessionId: session.id,
      providerId,
      userText: 'q1',
      assistantContent: 'a1',
      success: true,
      userMessageId: user1.id,
      assistantTurn: 1
    })
    const user2 = batchSessionService.createMessage(session.id, { parts: [{ type: 'text', text: 'q2' }] })
    insertPair(dbh, {
      sessionId: session.id,
      providerId,
      userText: 'q2',
      assistantContent: '',
      success: false,
      userMessageId: user2.id,
      assistantTurn: 3
    })
    if (options.compaction) {
      dbh.sqlite
        .prepare(
          `INSERT INTO batch_session_message (id, session_id, turn_index, role, data, searchable_text, status, compaction_summary, created_at, updated_at)
           VALUES (?, ?, -1, 'system', ?, '', 'success', ?, ?, ?)`
        )
        .run(
          randomUUID(),
          session.id,
          JSON.stringify({ parts: [{ type: 'compaction', summary: 'earlier summary', coveredThroughTurnIndex: 1 }] }),
          'earlier summary',
          Date.now(),
          Date.now()
        )
    }
    const current = batchSessionService.createMessage(session.id, { parts: [{ type: 'text', text: 'q3' }] })
    return { session, user1, pair1, user2, current }
  }

  it('carries only successful prior pairs and excludes failed turns', async () => {
    const { session, current } = sessionWithHistory()
    const pairs = await batchHistoryBuilder.listSuccessfulPairs(session.id)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].assistant.data).toMatchObject({
      parts: [expect.objectContaining({ content: 'a1' })]
    })

    const messages = await batchHistoryBuilder.buildForCurrentTurn(session.id, current.id)
    expect(messages.map((message) => [message.role, message.content])).toEqual([
      ['system', 'Be brief'],
      ['user', 'q1'],
      ['assistant', 'a1'],
      ['user', 'q3']
    ])
    const built = await new BatchInputBuilder().build({
      sessionId: session.id,
      userMessageId: current.id,
      requestId: randomUUID()
    })
    const parsed = JSON.parse(built.jsonl.trim()) as { body: { messages: unknown[] } }
    expect(parsed.body.messages).toHaveLength(4)
  })

  it('uses the newest compaction summary and skips covered turns in built history', async () => {
    const { session, current } = sessionWithHistory({ compaction: true })
    const messages = await batchHistoryBuilder.buildForCurrentTurn(session.id, current.id)
    expect(messages.map((message) => [message.role, message.content])).toEqual([
      ['system', 'Be brief'],
      ['system', 'Conversation summary of earlier turns:\nearlier summary'],
      ['user', 'q3']
    ])
  })

  it('compacts through the quick model, updates one system row on repeat, and keeps original turns intact', async () => {
    const { session, user1, current } = sessionWithHistory()
    batchSessionService.update(session.id, { compaction: { quickModelId: 'provider::model' } })
    const model = { id: 'provider::model', name: 'Model' }
    const getByKeySpy = vi.spyOn(modelService, 'getByKey').mockReturnValue(model as never)
    const generateText = vi.fn(async (request: { prompt: string }) => ({
      text: 'compact summary',
      prompt: request.prompt
    }))
    MockApplicationUtils.setService('AiService', { generateText })
    try {
      const usageBefore = dbh.sqlite.prepare('SELECT count(*) as count FROM ai_usage_record').get() as { count: number }
      const first = await batchCompactionService.compact(session.id, { force: true })
      expect(first.compacted).toBe(true)
      expect(first.summary).toBe('compact summary')
      expect(first.coveredThroughTurnIndex).toBe(1)
      expect(generateText).toHaveBeenCalledTimes(1)

      const systemRows = batchSessionService.listMessages(session.id).filter((m) => m.role === 'system')
      expect(systemRows).toHaveLength(1)
      expect(systemRows[0].data.parts[0]).toMatchObject({ type: 'compaction', summary: 'compact summary' })

      // Repeat compaction with no new history is a no-op.
      const noop = await batchCompactionService.compact(session.id, { force: true })
      expect(noop).toMatchObject({ compacted: false, reason: 'nothing_to_compact' })
      expect(generateText).toHaveBeenCalledTimes(1)

      // A new successful turn compacts again, updates the same system row and includes the existing summary.
      insertPair(dbh, {
        sessionId: session.id,
        providerId,
        userText: 'q3',
        assistantContent: 'a3',
        success: true,
        userMessageId: current.id,
        assistantTurn: current.turnIndex + 1
      })
      const second = await batchCompactionService.compact(session.id, { force: true })
      expect(second.compacted).toBe(true)
      expect(batchSessionService.listMessages(session.id).filter((m) => m.role === 'system')).toHaveLength(1)
      expect(generateText).toHaveBeenCalledTimes(2)
      const prompt = generateText.mock.calls[1][0].prompt
      expect(prompt).toContain('Existing summary')

      // Original rows are never deleted.
      expect(batchSessionService.getMessage(session.id, user1.id).data.parts[0]).toMatchObject({ text: 'q1' })

      const usageAfter = dbh.sqlite.prepare('SELECT count(*) as count FROM ai_usage_record').get() as { count: number }
      expect(usageAfter.count).toBe(usageBefore.count)
    } finally {
      getByKeySpy.mockRestore()
    }
  })
})

describe('BatchAttachmentMaterializer and input parsing', () => {
  const dbh = setupTestDatabase()

  beforeEach(() => {
    MockApplicationUtils.resetServices()
    const id = randomUUID()
    const now = Date.now()
    dbh.db
      .insert(fileEntryTable)
      .values({
        id,
        origin: 'internal',
        name: 'photo',
        ext: 'png',
        size: 4,
        cleanupPolicy: 'delete_when_unreferenced',
        createdAt: now,
        updatedAt: now
      })
      .run()
    MockApplicationUtils.setService('FileManager', {
      read: vi.fn(async () => ({ content: 'YWJjZA==', mime: 'image/png' }))
    })
  })

  it('omits images for non-vision models and sends data URLs for vision models', async () => {
    const fileEntryId = dbh.sqlite.prepare('SELECT id FROM file_entry LIMIT 1').get() as { id: string }
    const data = {
      parts: [
        { type: 'text' as const, text: 'look' },
        { type: 'image' as const, fileEntryId: fileEntryId.id, filename: 'photo.png', mediaType: 'image/png' }
      ]
    }
    const omitted = await materializeParts(data, { vision: false })
    expect(omitted).toContain('look')
    expect(omitted).toContain('Image attachment omitted')
    const included = await materializeParts(data, { vision: true })
    expect(Array.isArray(included)).toBe(true)
    expect((included as Array<{ type: string; image_url?: { url: string } }>)[1].image_url?.url).toBe(
      'data:image/png;base64,YWJjZA=='
    )
  })

  it('rejects malformed JSONL batch output rather than silently skipping it', () => {
    expect(() => parseBatchOutputJsonl('{"custom_id":"ok"}\n{broken\n')).toThrow(BatchOutputParseError)
  })
})

function providerFixture() {
  return {
    id: 'provider',
    type: 'custom' as const,
    name: 'Provider',
    apiKeys: [],
    settings: {
      baseUrl: 'https://batch.test/v1',
      batchesPath: '/batches',
      filesPath: '/files',
      timeout: 1000,
      extraHeaders: { 'X-Custom': 'yes' }
    },
    isEnabled: true,
    isBuiltin: false,
    orderKey: 'a0',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

describe('openaiBatchTransport', () => {
  it('uploads JSONL multipart with auth and explicit extra headers, and maps unknown statuses to previous', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({ id: 'file-1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      })
    )
    const provider = providerFixture()
    const uploaded = await openaiBatchTransport.uploadInputFile(
      { provider: provider, apiKey: 'sk-secret' },
      { filename: 'batch.jsonl', bytes: new TextEncoder().encode('{"a":1}\n') }
    )
    expect(uploaded.id).toBe('file-1')
    expect(calls[0].url).toBe('https://batch.test/v1/files')
    expect(calls[0].init.headers).toMatchObject({
      Authorization: 'Bearer sk-secret',
      'X-Custom': 'yes'
    })
    const form = calls[0].init.body as FormData
    expect(form.get('purpose')).toBe('batch')
    expect((form.get('file') as File).name).toBe('batch.jsonl')

    expect(mapRemoteStatus('in_progress')).toBe('in_progress')
    expect(mapRemoteStatus('unknown_status', 'finalizing')).toBe('finalizing')
    expect(mapRemoteStatus('cancelled')).toBe('cancelled')
    vi.unstubAllGlobals()
  })

  it('throws a non-retryable BatchTransportError with truncated body on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: 'bad key', code: 'invalid_api_key' } }), { status: 401 })
      )
    )
    await expect(
      openaiBatchTransport.retrieveBatch({ provider: providerFixture(), apiKey: 'sk-secret' }, 'batch-1')
    ).rejects.toMatchObject({
      name: 'BatchTransportError',
      status: 401,
      retryable: false,
      code: 'invalid_api_key',
      responseBody: expect.stringContaining('bad key')
    })
    const error = await openaiBatchTransport
      .retrieveBatch({ provider: providerFixture(), apiKey: 'sk-secret' }, 'batch-1')
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(BatchTransportError)
    vi.unstubAllGlobals()
  })
})
