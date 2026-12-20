import { randomUUID } from 'node:crypto'

import { setupTestDatabase } from '@test-helpers/db'
import { MockApplicationUtils } from '@test-mocks/main/application'
import { mockJobManager } from '@test-mocks/main/application'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fileEntryTable } from '@data/db/schemas/file'
import { batchCompactionService } from '@main/ai/batch/BatchCompactionService'

import { batchProviderService } from '../BatchProviderService'
import { batchRequestService } from '../BatchRequestService'
import { batchSessionService } from '../BatchSessionService'
import { batchSubmitService } from '../BatchSubmitService'

vi.mock('@application', async () => {
  const { mockApplicationFactory } = await import('@test-mocks/main/application')
  return mockApplicationFactory()
})

const { notifyDataApiDataChangeMock } = vi.hoisted(() => ({ notifyDataApiDataChangeMock: vi.fn() }))
vi.mock('@data/dataApiDataChange', () => ({ notifyDataApiDataChange: notifyDataApiDataChangeMock }))

interface FetchCall {
  url: string
  init: RequestInit
}

function jsonResponse(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function outputLine(
  customId: string,
  content = 'answer',
  usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 }
) {
  return JSON.stringify({
    id: `out-${customId}`,
    custom_id: customId,
    response: {
      status_code: 200,
      body: {
        choices: [{ message: { role: 'assistant', content } }],
        usage: {
          prompt_tokens: usage.input_tokens,
          completion_tokens: usage.output_tokens,
          total_tokens: usage.total_tokens
        }
      }
    },
    usage
  })
}

describe('batch conversation runtime services', () => {
  const dbh = setupTestDatabase()
  let providerId = ''
  const fileBytes = new Map<string, Uint8Array>()
  const testFileManager = {
    createInternalEntry: vi.fn(
      async (params: { source: 'bytes'; data: Uint8Array; name?: string; ext?: string | null }) => {
        const id = randomUUID()
        fileBytes.set(id, params.data)
        const now = Date.now()
        dbh.db
          .insert(fileEntryTable)
          .values({
            id,
            origin: 'internal',
            name: params.name ?? 'file',
            ext: params.ext ?? null,
            size: params.data.byteLength,
            cleanupPolicy: 'delete_when_unreferenced',
            createdAt: now,
            updatedAt: now
          })
          .run()
        return { id, name: params.name ?? 'file', ext: params.ext ?? null }
      }
    ),
    read: vi.fn(async (id: string) => ({
      content: new TextDecoder().decode(fileBytes.get(id) ?? new Uint8Array()),
      mime: 'text/plain'
    })),
    getById: vi.fn(async (id: string) => ({ id, name: 'file', ext: null })),
    getPhysicalPath: vi.fn((id: string) => `/mock/files/${id}`)
  }

  beforeEach(() => {
    notifyDataApiDataChangeMock.mockClear()
    mockJobManager.enqueue.mockClear()
    fileBytes.clear()
    testFileManager.createInternalEntry.mockClear()
    testFileManager.read.mockClear()
    MockApplicationUtils.setService('FileManager', testFileManager)
    providerId = batchProviderService.create({
      type: 'custom',
      name: `Provider ${Math.random().toString(36).slice(2)}`,
      apiKeys: [{ id: 'key-1', key: 'sk-test-secret', isEnabled: true }],
      settings: {
        baseUrl: 'https://batch.test/v1',
        pollIntervalMs: 15_000,
        defaultCompletionWindow: '24h'
      },
      isEnabled: true
    }).id
  })

  function createSession(overrides: Record<string, unknown> = {}) {
    return batchSessionService.create({
      batchProviderId: providerId,
      name: 'Session',
      modelId: 'test-model',
      ...overrides
    })
  }

  function createUserMessage(sessionId: string, text = 'hello') {
    return batchSessionService.createMessage(sessionId, { parts: [{ type: 'text', text }] })
  }

  function installFetch(handler: (call: FetchCall) => Response | Promise<Response>) {
    const calls: FetchCall[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = { url: String(input), init: init ?? {} }
      calls.push(call)
      return handler(call)
    })
    vi.stubGlobal('fetch', fetchMock)
    return { calls, fetchMock }
  }

  function installSubmitFlow(remoteBatchId = 'batch-1') {
    return installFetch((call) => {
      if (call.url.endsWith('/files') && call.init.method === 'POST') {
        return jsonResponse({ id: 'file-in-1', object: 'file' })
      }
      if (call.url.endsWith('/batches') && call.init.method === 'POST') {
        return jsonResponse({
          id: remoteBatchId,
          object: 'batch',
          status: 'validating',
          input_file_id: 'file-in-1',
          request_counts: { total: 1, completed: 0, failed: 0 }
        })
      }
      if (call.url.endsWith(`/batches/${remoteBatchId}`) && (!call.init.method || call.init.method === 'GET')) {
        return jsonResponse({
          id: remoteBatchId,
          status: 'in_progress',
          input_file_id: 'file-in-1',
          request_counts: { total: 1, completed: 0, failed: 0 }
        })
      }
      throw new Error(`Unexpected fetch ${call.init.method ?? 'GET'} ${call.url}`)
    })
  }

  describe('BatchSessionService', () => {
    it('creates, updates, orders and removes sessions and tracks message turns', () => {
      const a = createSession({ name: 'First' })
      const b = createSession({ name: 'Second' })
      expect(a.endpoint).toBe('/v1/chat/completions')
      expect(batchSessionService.list().map((s) => s.id)).toEqual([a.id, b.id])

      batchSessionService.update(a.id, { name: 'Renamed', endpoint: '/custom/completions' })
      expect(batchSessionService.get(a.id)).toMatchObject({ name: 'Renamed', isNameManuallyEdited: true })

      batchSessionService.move(b.id, { before: a.id })
      expect(batchSessionService.list().map((s) => s.id)).toEqual([b.id, a.id])

      const user1 = createUserMessage(a.id, 'one')
      const user2 = createUserMessage(a.id, 'two')
      expect([user1.turnIndex, user2.turnIndex]).toEqual([0, 1])
      const messages = batchSessionService.listMessages(a.id)
      expect(messages.map((m) => m.id)).toEqual([user2.id, user1.id])

      batchSessionService.remove(b.id)
      expect(batchSessionService.list().map((s) => s.id)).toEqual([a.id])
    })
  })

  describe('BatchSubmitService + BatchRequestService', () => {
    it('submits JSONL, carries prior successful history, persists input, and settles completed result', async () => {
      const session = createSession()
      // First successful pair is inserted directly so the next turn must carry it as prior history.
      const priorUser = createUserMessage(session.id, 'previous question')
      const assistantTurn = 1
      dbh.sqlite
        .prepare(
          `INSERT INTO batch_request (id, session_id, user_message_id, assistant_message_id, batch_provider_id, remote_batch_id, status, endpoint, completion_window, poll_interval_ms, idempotency_key, created_at, updated_at, completed_at)
 VALUES (?, ?, ?, NULL, ?, 'batch-prior', 'completed', '/v1/chat/completions', '24h', 15000, ?, ?, ?, ?)`
        )
        .run(
          '11111111-1111-4111-8111-111111111112',
          session.id,
          priorUser.id,
          providerId,
          `prior-${session.id}`,
          Date.now(),
          Date.now(),
          Date.now()
        )
      dbh.sqlite
        .prepare(
          `INSERT INTO batch_session_message (id, session_id, turn_index, role, data, searchable_text, status, request_id, created_at, updated_at)
           VALUES (?, ?, ?, 'assistant', ?, '', 'success', ?, ?, ?)`
        )
        .run(
          '11111111-1111-4111-8111-111111111111',
          session.id,
          assistantTurn,
          JSON.stringify({
            parts: [
              {
                type: 'batch-result',
                requestId: '11111111-1111-4111-8111-111111111112',
                status: 'completed',
                content: 'previous answer'
              }
            ]
          }),
          '11111111-1111-4111-8111-111111111112',
          Date.now(),
          Date.now()
        )
      dbh.sqlite
        .prepare('UPDATE batch_request SET assistant_message_id = ? WHERE id = ?')
        .run('11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111112')

      const currentUser = createUserMessage(session.id, 'current question')
      const flow = installSubmitFlow()
      const submitted = await batchSubmitService.submit(session.id, currentUser.id)

      expect(submitted.status).toBe('validating')
      expect(submitted.remoteBatchId).toBe('batch-1')
      expect(submitted.inputFileId).toBe('file-in-1')
      expect(mockJobManager.enqueue).toHaveBeenCalledWith(
        'batch.poll',
        { requestId: submitted.id },
        expect.objectContaining({
          idempotencyKey: `batch-poll:${submitted.id}`,
          scheduledAt: expect.any(Number)
        })
      )

      const uploadCall = flow.calls.find((call) => call.url.endsWith('/files'))
      const createCall = flow.calls.find((call) => call.url.endsWith('/batches') && call.init.method === 'POST')
      if (!uploadCall || !createCall) throw new Error('expected upload and create calls')
      expect(uploadCall.init.headers).toMatchObject({ Authorization: 'Bearer sk-test-secret' })
      expect(String((uploadCall.init.body as FormData).get('purpose'))).toBe('batch')
      const createBody = JSON.parse(String(createCall.init.body)) as Record<string, unknown>
      expect(createBody).toMatchObject({
        input_file_id: 'file-in-1',
        endpoint: '/v1/chat/completions',
        completion_window: '24h'
      })

      const fileIds = batchRequestService.listFiles(submitted.id)
      expect(fileIds.map((file) => file.role)).toEqual(['input'])
      const inputCall = testFileManager.createInternalEntry.mock.calls.find(
        (call) => (call[0] as { name?: string }).name === `batch-${submitted.id}-input`
      )
      if (!inputCall) throw new Error('expected input file call')
      const inputText = new TextDecoder().decode((inputCall[0] as { data: Uint8Array }).data)
      const line = JSON.parse(inputText.trim()) as {
        custom_id: string
        method: string
        url: string
        body: { model: string; stream: boolean; messages: Array<{ role: string; content: string }> }
      }
      expect(line).toMatchObject({
        custom_id: submitted.id,
        method: 'POST',
        url: '/v1/chat/completions'
      })
      expect(line.body.model).toBe('test-model')
      expect(line.body.stream).toBe(false)
      expect(line.body.messages.map((message) => [message.role, message.content])).toEqual([
        ['user', 'previous question'],
        ['assistant', 'previous answer'],
        ['user', 'current question']
      ])

      const placeholder = batchSessionService
        .listMessages(session.id)
        .find((message) => message.id === submitted.assistantMessageId)
      expect(placeholder?.status).toBe('pending')
      expect(placeholder?.data.parts[0]).toMatchObject({
        type: 'batch-status',
        requestId: submitted.id,
        status: 'validating'
      })

      // Poll in progress.
      const inProgress = await batchRequestService.poll(submitted.id, { force: true })
      expect(inProgress.status).toBe('in_progress')
      expect(inProgress.pollAttempts).toBe(1)
      expect(Date.parse(inProgress.nextPollAt!)).toBeGreaterThan(Date.now())

      // Poll completed and download output.
      const completedLines =
        outputLine('11111111-1111-4111-8111-111111111112', 'unrelated') +
        '\n' +
        outputLine(submitted.id, 'final answer') +
        '\n'
      installFetch((call) => {
        if (call.url.endsWith('/batches/batch-1')) {
          return jsonResponse({
            id: 'batch-1',
            status: 'completed',
            input_file_id: 'file-in-1',
            output_file_id: 'file-out-1',
            request_counts: { total: 1, completed: 1, failed: 0 }
          })
        }
        if (call.url.endsWith('/files/file-out-1/content')) {
          return new Response(completedLines, { status: 200 })
        }
        throw new Error(`Unexpected fetch ${call.url}`)
      })
      const completed = await batchRequestService.poll(submitted.id, { force: true })
      expect(completed.status).toBe('completed')
      expect(completed.outputFileId).toBe('file-out-1')
      expect(completed.requestCounts).toEqual({ total: 1, completed: 1, failed: 0 })
      expect(completed.usage).toMatchObject({ input_tokens: 10, output_tokens: 5, total_tokens: 15 })
      const settled = batchSessionService
        .listMessages(session.id)
        .find((message) => message.id === submitted.assistantMessageId)
      expect(settled?.status).toBe('success')
      expect(settled?.stats).toMatchObject({ inputTokens: 10, outputTokens: 5, totalTokens: 15 })
      expect(settled?.data.parts).toEqual([
        expect.objectContaining({ type: 'batch-result', status: 'completed', content: 'final answer' })
      ])
      expect(batchRequestService.listFiles(submitted.id).map((file) => file.role)).toEqual(['input', 'output'])

      // A stale duplicate poll is a no-op once terminal.
      const fetchAfterTerminal = installFetch(() => {
        throw new Error('should not fetch terminal batch')
      })
      expect((await batchRequestService.poll(submitted.id, { force: true })).status).toBe('completed')
      expect(fetchAfterTerminal.fetchMock).not.toHaveBeenCalled()
    })

    it('treats transient polling failures as retryable with backoff and keeps the request non-terminal', async () => {
      const session = createSession()
      const user = createUserMessage(session.id)
      installSubmitFlow()
      const submitted = await batchSubmitService.submit(session.id, user.id)

      installFetch(() => jsonResponse({ error: { message: 'upstream unavailable' } }, 503))
      const failedPoll = await batchRequestService.poll(submitted.id, { force: true })
      expect(failedPoll.status).toBe('validating')
      expect(failedPoll.pollAttempts).toBe(1)
      expect(failedPoll.error?.message).toContain('upstream unavailable')
      expect(Date.parse(failedPoll.nextPollAt!)).toBeGreaterThan(Date.now())
      expect(batchRequestService.get(submitted.id).status).toBe('validating')

      // Respects next_poll_at unless forced.
      const fetchBeforeDue = installFetch(() => {
        throw new Error('should not poll before due')
      })
      await batchRequestService.poll(submitted.id)
      expect(fetchBeforeDue.fetchMock).not.toHaveBeenCalled()
    })

    it('marks malformed or unmatched output as a parse failure', async () => {
      const session = createSession()
      const user = createUserMessage(session.id)
      installSubmitFlow()
      const submitted = await batchSubmitService.submit(session.id, user.id)
      installFetch((call) => {
        if (call.url.endsWith('/batches/batch-1')) {
          return jsonResponse({
            id: 'batch-1',
            status: 'completed',
            output_file_id: 'file-out-1',
            request_counts: { total: 1, completed: 1, failed: 0 }
          })
        }
        return new Response('{not valid json}\n', { status: 200 })
      })
      const failed = await batchRequestService.poll(submitted.id, { force: true })
      expect(failed.status).toBe('failed')
      expect(failed.error?.code).toBe('output_parse_error')
      const assistant = batchSessionService
        .listMessages(session.id)
        .find((message) => message.id === submitted.assistantMessageId)
      expect(assistant?.status).toBe('error')
      expect(assistant?.data.parts[0]).toMatchObject({ type: 'batch-result', status: 'failed' })
    })

    it('cancels remote requests and settles cancelled state; supports poll interval changes and resume', async () => {
      const session = createSession()
      const user = createUserMessage(session.id)
      installSubmitFlow()
      const submitted = await batchSubmitService.submit(session.id, user.id)

      const updated = await batchRequestService.setPollInterval(submitted.id, { pollIntervalMs: 60_000 })
      expect(updated.pollIntervalMs).toBe(60_000)
      expect(Date.parse(updated.nextPollAt!)).toBeGreaterThan(Date.now() + 50_000)

      const resumed = await batchRequestService.resumePolling(submitted.id)
      expect(Date.parse(resumed.nextPollAt!)).toBeLessThanOrEqual(Date.now() + 1000)

      installFetch((call) => {
        if (call.url.endsWith('/batches/batch-1/cancel')) {
          return jsonResponse({ id: 'batch-1', status: 'cancelling' })
        }
        if (call.url.endsWith('/batches/batch-1')) {
          return jsonResponse({ id: 'batch-1', status: 'cancelled' })
        }
        throw new Error(`Unexpected fetch ${call.url}`)
      })
      const cancelling = await batchRequestService.cancel(submitted.id)
      expect(cancelling.status).toBe('cancelling')
      expect(cancelling.cancelRequested).toBe(true)

      const cancelled = await batchRequestService.poll(submitted.id, { force: true })
      expect(cancelled.status).toBe('cancelled')
      const assistant = batchSessionService
        .listMessages(session.id)
        .find((message) => message.id === submitted.assistantMessageId)
      expect(assistant?.status).toBe('paused')
      expect(assistant?.data.parts[0]).toMatchObject({ type: 'batch-result', status: 'cancelled' })

      // Resume on a terminal request is a no-op.
      installFetch(() => {
        throw new Error('should not fetch')
      })
      expect((await batchRequestService.resumePolling(submitted.id)).status).toBe('cancelled')
    })

    it('cancel failure leaves the request non-terminal and polling scheduled', async () => {
      const session = createSession()
      const user = createUserMessage(session.id)
      installSubmitFlow()
      const submitted = await batchSubmitService.submit(session.id, user.id)
      mockJobManager.enqueue.mockClear()
      installFetch(() => jsonResponse({ error: { message: 'cancel temporarily unavailable' } }, 503))
      const afterCancel = await batchRequestService.cancel(submitted.id)
      expect(afterCancel.status).toBe('validating')
      expect(afterCancel.cancelRequested).toBe(true)
      expect(afterCancel.error?.message).toContain('temporarily unavailable')
      expect(mockJobManager.enqueue).toHaveBeenCalled()
    })
  })

  describe('BatchCompactionService', () => {
    it('compaction failure propagates without mutating messages', async () => {
      const session = createSession()
      const user = createUserMessage(session.id, 'question')
      const assistantId = '22222222-2222-4222-8222-222222222222'
      dbh.sqlite
        .prepare(
          `INSERT INTO batch_request (id, session_id, user_message_id, assistant_message_id, batch_provider_id, remote_batch_id, status, endpoint, completion_window, poll_interval_ms, idempotency_key, created_at, updated_at, completed_at)
           VALUES (?, ?, ?, NULL, ?, 'batch-prior', 'completed', '/v1/chat/completions', '24h', 15000, ?, ?, ?, ?)`
        )
        .run(
          '22222222-2222-4222-8222-222222222223',
          session.id,
          user.id,
          providerId,
          `compact-${session.id}`,
          Date.now(),
          Date.now(),
          Date.now()
        )
      dbh.sqlite
        .prepare(
          `INSERT INTO batch_session_message (id, session_id, turn_index, role, data, searchable_text, status, request_id, created_at, updated_at)
           VALUES (?, ?, 1, 'assistant', ?, '', 'success', ?, ?, ?)`
        )
        .run(
          assistantId,
          session.id,
          JSON.stringify({
            parts: [
              {
                type: 'batch-result',
                requestId: '22222222-2222-4222-8222-222222222223',
                status: 'completed',
                content: 'ans'
              }
            ]
          }),
          '22222222-2222-4222-8222-222222222223',
          Date.now(),
          Date.now()
        )
      dbh.sqlite
        .prepare('UPDATE batch_request SET assistant_message_id = ? WHERE id = ?')
        .run(assistantId, '22222222-2222-4222-8222-222222222223')

      await expect(batchCompactionService.compact(session.id, { force: true })).rejects.toThrow()
      expect(batchSessionService.listMessages(session.id).filter((m) => m.role === 'system')).toHaveLength(0)
    })
  })
})
