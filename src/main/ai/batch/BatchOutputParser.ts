import { BatchResultItemSchema, type BatchResultItem, type BatchResultLine } from '@shared/data/types/batch'

export interface ParsedBatchUsage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export interface ParsedBatchResult {
  customId: string
  ok: boolean
  content?: string
  errorMessage?: string
  usage?: ParsedBatchUsage
  raw: BatchResultLine
}

export class BatchOutputParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BatchOutputParseError'
  }
}

function numeric(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function extractUsage(raw: Record<string, unknown>, fallback?: ParsedBatchUsage): ParsedBatchUsage | undefined {
  const input = numeric(raw.input_tokens) ?? numeric(raw.prompt_tokens) ?? fallback?.inputTokens
  const output = numeric(raw.output_tokens) ?? numeric(raw.completion_tokens) ?? fallback?.outputTokens
  const total =
    numeric(raw.total_tokens) ??
    (input != null || output != null ? (input ?? 0) + (output ?? 0) : fallback?.totalTokens)
  if (input == null && output == null && total == null) return undefined
  return {
    ...(input != null ? { inputTokens: input } : {}),
    ...(output != null ? { outputTokens: output } : {}),
    ...(total != null ? { totalTokens: total } : {})
  }
}

function parseBody(body: unknown): unknown {
  if (typeof body !== 'string') return body
  try {
    return JSON.parse(body)
  } catch {
    return body
  }
}

function extractErrorMessage(body: unknown): string | undefined {
  if (typeof body === 'string') return body.trim() || undefined
  if (!body || typeof body !== 'object') return undefined
  const record = body as Record<string, unknown>
  const error = record.error
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const err = error as Record<string, unknown>
    const message = typeof err.message === 'string' ? err.message : undefined
    const code = typeof err.code === 'string' ? err.code : undefined
    if (message && code) return `${code}: ${message}`
    if (message) return message
    if (code) return code
  }
  if (typeof record.message === 'string') return record.message
  return undefined
}

function extractContentFromBody(body: unknown): string | undefined {
  if (typeof body === 'string') return body
  if (!body || typeof body !== 'object') return undefined
  const record = body as Record<string, unknown>

  if (typeof record.output_text === 'string') return record.output_text

  // Chat Completions shape.
  if (Array.isArray(record.choices) && record.choices.length > 0) {
    const choice = record.choices[0] as Record<string, unknown>
    const message = choice.message as Record<string, unknown> | undefined
    const content = message?.content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      const text = content
        .map((part) => {
          if (typeof part === 'string') return part
          if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
            return (part as Record<string, unknown>).text as string
          }
          return ''
        })
        .join('')
      if (text) return text
    }
    if (typeof choice.text === 'string') return choice.text
  }

  // Responses API shape.
  if (Array.isArray(record.output)) {
    const pieces: string[] = []
    for (const item of record.output) {
      if (!item || typeof item !== 'object') continue
      const outputItem = item as Record<string, unknown>
      if (typeof outputItem.text === 'string') pieces.push(outputItem.text)
      if (Array.isArray(outputItem.content)) {
        for (const content of outputItem.content) {
          if (!content || typeof content !== 'object') continue
          const contentRecord = content as Record<string, unknown>
          if (typeof contentRecord.text === 'string') pieces.push(contentRecord.text)
        }
      }
    }
    if (pieces.length > 0) return pieces.join('')
  }

  if (typeof record.content === 'string') return record.content
  return undefined
}

export function parseBatchOutputLine(rawLine: string): BatchResultItem {
  const trimmed = rawLine.trim()
  if (!trimmed) throw new BatchOutputParseError('Empty batch output line')
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (error) {
    throw new BatchOutputParseError(
      `Malformed batch output JSON: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  const result = BatchResultItemSchema.safeParse(parsed)
  if (!result.success) {
    throw new BatchOutputParseError(`Invalid batch output line: ${result.error.issues[0]?.message ?? 'unknown error'}`)
  }
  return result.data
}

export function parseBatchOutputJsonl(text: string): BatchResultItem[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0)
  return lines.map(parseBatchOutputLine)
}

export function parseBatchResult(item: BatchResultItem): ParsedBatchResult {
  const usage = extractUsage(
    item.usage ? item.usage : {},
    item.response && typeof item.response === 'object' && item.response.body && typeof item.response.body === 'object'
      ? extractUsage((parseBody(item.response.body) as Record<string, unknown>).usage as Record<string, unknown>)
      : undefined
  )

  if (item.error) {
    const message =
      [item.error.code, item.error.message].filter(Boolean).join(': ') || 'Batch request failed with an item error'
    return { customId: item.custom_id, ok: false, errorMessage: message, usage, raw: item }
  }
  if (!item.response) {
    return { customId: item.custom_id, ok: false, errorMessage: 'Batch result is missing response', usage, raw: item }
  }
  const statusCode = item.response.status_code
  const body = parseBody(item.response.body)
  if (!Number.isInteger(statusCode) || statusCode < 200 || statusCode >= 300) {
    const message = extractErrorMessage(body) ?? `Batch request failed with HTTP ${statusCode}`
    return { customId: item.custom_id, ok: false, errorMessage: message, usage, raw: item }
  }
  const content = extractContentFromBody(body)
  if (content === undefined) {
    return {
      customId: item.custom_id,
      ok: false,
      errorMessage: 'Batch response contained no text content',
      usage,
      raw: item
    }
  }
  return { customId: item.custom_id, ok: true, content, usage, raw: item }
}

export function extractBatchResultFromJsonl(
  text: string,
  requestId: string
): ParsedBatchResult & { item: BatchResultItem } {
  const items = parseBatchOutputJsonl(text)
  const item = items.find((candidate) => candidate.custom_id === requestId)
  if (!item) throw new BatchOutputParseError(`Batch output file has no line matching custom_id "${requestId}"`)
  return { ...parseBatchResult(item), item }
}

export function toBatchMessageStats(usage: ParsedBatchUsage | undefined) {
  if (!usage) return undefined
  return {
    ...(usage.inputTokens != null ? { inputTokens: usage.inputTokens } : {}),
    ...(usage.outputTokens != null ? { outputTokens: usage.outputTokens } : {}),
    ...(usage.totalTokens != null ? { totalTokens: usage.totalTokens } : {})
  }
}
