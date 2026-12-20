import { estimateTokenCount } from 'tokenx'

import { application } from '@application'
import { extractDocumentText, noExtractableTextNote } from '@main/ai/messages/attachmentTextExtraction'
import {
  BATCH_ESTIMATED_TOKENS_PER_IMAGE,
  type BatchFilePart,
  type BatchImagePart,
  type BatchMessageData
} from '@shared/data/types/batch'
import type { Model } from '@shared/data/types/model'
import { isVisionModel } from '@shared/utils/model'

export type BatchChatContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export type BatchChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | BatchChatContentPart[]
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'svg', 'avif'])

function isImagePart(part: BatchFilePart | BatchImagePart): part is BatchImagePart {
  if (part.type === 'image') return true
  if (part.mediaType?.startsWith('image/')) return true
  const ext = part.filename.split('.').pop()?.toLowerCase() ?? ''
  return IMAGE_EXTENSIONS.has(ext)
}

async function readFileBase64(entryId: string): Promise<{ content: string; mime: string }> {
  const fileManager = application.get('FileManager')
  const result = await fileManager.read(entryId, { encoding: 'base64' })
  return { content: result.content, mime: result.mime }
}

async function readFilePath(entryId: string): Promise<string> {
  const fileManager = application.get('FileManager')
  const result = await fileManager.read(entryId, { encoding: 'text' })
  return result.content
}

/**
 * Turn persisted batch message parts into OpenAI chat-completions message content.
 * Documents are extracted to text; images are sent as data URLs only when the
 * session model supports vision, otherwise replaced with an omission note.
 */
export async function materializeParts(
  data: BatchMessageData,
  opts: { vision: boolean }
): Promise<string | BatchChatContentPart[]> {
  const textParts: string[] = []
  const imageParts: BatchChatContentPart[] = []
  const attachmentIds: string[] = []

  for (const part of data.parts) {
    if (part.type === 'text') {
      if (part.text.trim()) textParts.push(part.text)
      continue
    }
    if (part.type === 'batch-status' || part.type === 'batch-result' || part.type === 'compaction') continue
    attachmentIds.push(part.fileEntryId)

    if (isImagePart(part)) {
      if (!opts.vision) {
        textParts.push(`[Image attachment omitted: ${part.filename}. The current model does not support image input.]`)
        continue
      }
      try {
        const { content, mime } = await readFileBase64(part.fileEntryId)
        const mediaType = part.mediaType ?? mime ?? 'image/png'
        imageParts.push({
          type: 'image_url',
          image_url: { url: `data:${mediaType};base64,${content}` }
        })
      } catch {
        textParts.push(`[Image attachment could not be read: ${part.filename}]`)
      }
      continue
    }

    try {
      const extracted = await extractDocumentText(part.fileEntryId)
      if (extracted === null) {
        textParts.push(noExtractableTextNote(part.filename))
      } else {
        const text = (extracted ?? (await readFilePath(part.fileEntryId))).trim()
        textParts.push(text ? `[File: ${part.filename}]\n${text}` : noExtractableTextNote(part.filename))
      }
    } catch {
      try {
        const text = (await readFilePath(part.fileEntryId)).trim()
        textParts.push(text ? `[File: ${part.filename}]\n${text}` : noExtractableTextNote(part.filename))
      } catch {
        textParts.push(`[File attachment could not be extracted: ${part.filename}]`)
      }
    }
  }

  if (imageParts.length === 0) return textParts.join('\n\n')
  const content: BatchChatContentPart[] = []
  if (textParts.length > 0) content.push({ type: 'text', text: textParts.join('\n\n') })
  content.push(...imageParts)
  return content
}

export async function materializeUserMessage(data: BatchMessageData, model: Model | null): Promise<BatchChatMessage> {
  const vision = model != null && isVisionModel(model)
  return {
    role: 'user',
    content: await materializeParts(data, { vision })
  }
}

export function resultContentFromData(data: BatchMessageData): string {
  const parts = data.parts
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]
    if (part.type === 'batch-result' && part.content) return part.content
    if (part.type === 'text' && part.text) return part.text
  }
  return ''
}

export function estimateChatMessageTokens(message: BatchChatMessage): number {
  const content = message.content
  if (typeof content === 'string') return estimateTextTokens(content)
  let total = 4
  for (const part of content) {
    if (part.type === 'text') total += estimateTextTokens(part.text)
    else total += BATCH_ESTIMATED_TOKENS_PER_IMAGE
  }
  return total
}

function estimateTextTokens(text: string): number {
  if (!text) return 0
  // `tokenx` is the repository's dialect-agnostic heuristic token estimate.
  // Imported lazily through require-free dynamic access in tests would hide sync-ness;
  // keep this small local wrapper around the package's exported function.
  return estimateTokenCount(text)
}
