import { describe, expect, it } from 'vitest'

import {
  FUNASR_MODEL_ID,
  KOKORO_TTS_MODEL_ID,
  QWEN3_ASR_MODEL_ID,
  isSpeechModelId,
  isTranscriptionModelId
} from '../localVoice'

describe('voice model identity validation', () => {
  it('rejects unknown and wrong-capability identifiers', () => {
    expect(isTranscriptionModelId(QWEN3_ASR_MODEL_ID)).toBe(true)
    expect(isTranscriptionModelId(FUNASR_MODEL_ID)).toBe(true)
    expect(isTranscriptionModelId(KOKORO_TTS_MODEL_ID)).toBe(false)
    expect(isSpeechModelId(KOKORO_TTS_MODEL_ID)).toBe(true)
    expect(isSpeechModelId(FUNASR_MODEL_ID)).toBe(false)
    expect(isSpeechModelId('unknown')).toBe(false)
    expect(isTranscriptionModelId('')).toBe(false)
  })
})
