import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  FUNASR_MODEL_ID,
  KOKORO_TTS_MODEL_ID,
  QWEN3_ASR_MODEL_ID,
  QWEN3_TTS_MODEL_ID,
  TranscriptionLanguageSource,
  VoiceModelSupport
} from '@shared/ai/localVoice'

import { resolveSpeechConfiguration, resolveTranscriptionConfiguration } from '../localAdapters'
import { funAsrTranscriptionDefinition } from '../localAdapters/funasr'
import { kokoroSpeechDefinition } from '../localAdapters/kokoroTts'
import { qwen3AsrTranscriptionDefinition } from '../localAdapters/qwen3Asr'
import { qwen3SpeechDefinition } from '../localAdapters/qwen3Tts'
import { VoiceRuntimeError } from '../VoiceRuntimeError'

const mac = { platform: 'darwin', arch: 'arm64', majorVersion: 26 }
const mlxMac = { ...mac, minorVersion: 2 }
const language = { source: TranscriptionLanguageSource.Interface, locale: 'zh-CN' } as const

afterEach(() => vi.restoreAllMocks())

describe('voice product defaults', () => {
  it('uses an installed local recognizer when the system language resource is missing', async () => {
    vi.spyOn(funAsrTranscriptionDefinition, 'support').mockReturnValue(VoiceModelSupport.Supported)
    vi.spyOn(funAsrTranscriptionDefinition, 'status').mockResolvedValue({ status: 'ready' })
    expect(await resolveTranscriptionConfiguration({ language }, undefined, mac)).toEqual({
      capabilities: { transcription: [{ input: 'audio', output: 'final' }] },
      modelId: FUNASR_MODEL_ID,
      language: { source: TranscriptionLanguageSource.ModelDefault },
      status: { status: 'ready' }
    })
  })

  it('keeps an explicit unavailable choice instead of using another installed engine', async () => {
    vi.spyOn(qwen3AsrTranscriptionDefinition, 'status').mockResolvedValue({
      status: 'not_installed',
      reason: 'model_required'
    })
    vi.spyOn(funAsrTranscriptionDefinition, 'support').mockReturnValue(VoiceModelSupport.Supported)
    vi.spyOn(funAsrTranscriptionDefinition, 'status').mockResolvedValue({ status: 'ready' })
    expect(
      await resolveTranscriptionConfiguration({ modelId: QWEN3_ASR_MODEL_ID, language }, undefined, mlxMac)
    ).toMatchObject({
      modelId: QWEN3_ASR_MODEL_ID,
      status: { status: 'not_installed', reason: 'model_required' }
    })
  })

  it('keeps an explicit recognizer and its language when Windows cannot run that model', async () => {
    const savedLanguage = { source: TranscriptionLanguageSource.Explicit, locale: 'zh-CN' } as const
    expect(
      await resolveTranscriptionConfiguration({ modelId: QWEN3_ASR_MODEL_ID, language: savedLanguage }, undefined, {
        platform: 'win32',
        arch: 'x64'
      })
    ).toEqual({
      modelId: QWEN3_ASR_MODEL_ID,
      language: savedLanguage,
      status: { status: 'unsupported', reason: 'unsupported' }
    })
  })

  it('keeps an explicit recognizer failed when inspection throws a recoverable error', async () => {
    vi.spyOn(qwen3AsrTranscriptionDefinition, 'status').mockRejectedValue(new VoiceRuntimeError('operation_failed'))
    const savedLanguage = { source: TranscriptionLanguageSource.Interface, locale: 'zh-CN' } as const
    expect(
      await resolveTranscriptionConfiguration(
        { modelId: QWEN3_ASR_MODEL_ID, language: savedLanguage },
        undefined,
        mlxMac
      )
    ).toEqual({
      modelId: QWEN3_ASR_MODEL_ID,
      language: savedLanguage,
      status: { status: 'failed', reason: 'operation_failed' }
    })
  })

  it('offers a preparation state when no recognizer is ready', async () => {
    vi.spyOn(funAsrTranscriptionDefinition, 'status').mockResolvedValue({
      status: 'not_installed',
      reason: 'model_required'
    })
    expect(await resolveTranscriptionConfiguration({ language }, undefined, mac)).toMatchObject({
      modelId: FUNASR_MODEL_ID,
      status: { status: 'not_installed', reason: 'model_required' }
    })
  })

  it('uses the native language default regardless of voice ID order and preserves an explicit choice', async () => {
    const eddy = { id: 'com.apple.eloquence.zh-CN.Eddy', name: 'Eddy', locale: 'zh-CN' }
    const tingting = { id: 'com.apple.voice.compact.zh-CN.Tingting', name: 'Tingting', locale: 'zh-CN' }
    vi.spyOn(qwen3SpeechDefinition, 'voices').mockResolvedValue([eddy, tingting])
    vi.spyOn(qwen3SpeechDefinition, 'getDefaultVoice').mockResolvedValue(tingting)
    vi.spyOn(qwen3SpeechDefinition, 'status').mockResolvedValue({ status: 'ready' })
    expect(
      await resolveSpeechConfiguration({ modelId: QWEN3_TTS_MODEL_ID, language: 'zh-CN' }, undefined, mlxMac)
    ).toEqual({
      modelId: QWEN3_TTS_MODEL_ID,
      language: 'zh-CN',
      voice: tingting.id,
      speed: 1,
      status: { status: 'ready' }
    })
    expect(
      await resolveSpeechConfiguration(
        { modelId: QWEN3_TTS_MODEL_ID, language: 'zh-CN', voice: eddy.id },
        undefined,
        mlxMac
      )
    ).toMatchObject({
      voice: eddy.id,
      status: { status: 'ready' }
    })
  })

  it.each([null, { id: 'english', name: 'English', locale: 'en-US' }])(
    'does not substitute a listed voice when the native default is absent or in another language',
    async (voice) => {
      vi.spyOn(qwen3SpeechDefinition, 'voices').mockResolvedValue([{ id: 'chinese', name: 'Chinese', locale: 'zh-CN' }])
      vi.spyOn(qwen3SpeechDefinition, 'getDefaultVoice').mockResolvedValue(voice)
      expect(
        await resolveSpeechConfiguration({ modelId: QWEN3_TTS_MODEL_ID, language: 'zh-CN' }, undefined, mlxMac)
      ).toMatchObject({
        status: { status: 'not_installed', reason: 'voice_unavailable' }
      })
    }
  )

  it.each([
    [mlxMac, qwen3SpeechDefinition, QWEN3_TTS_MODEL_ID],
    [{ platform: 'win32', arch: 'x64' }, kokoroSpeechDefinition, KOKORO_TTS_MODEL_ID]
  ])('matches language tags without regard to case on %j', async (environment, definition, modelId) => {
    vi.spyOn(definition, 'voices').mockResolvedValue([{ id: 'english', name: 'English', locale: 'en-US' }])
    vi.spyOn(definition, 'getDefaultVoice').mockResolvedValue({ id: 'english', name: 'English', locale: 'en-US' })
    vi.spyOn(definition, 'status').mockResolvedValue({ status: 'ready' })
    for (const voice of [undefined, 'english']) {
      expect(await resolveSpeechConfiguration({ modelId, language: 'en-us', voice }, undefined, environment)).toEqual({
        modelId,
        language: 'en-US',
        voice: 'english',
        speed: 1,
        status: { status: 'ready' }
      })
    }
    expect(
      await resolveSpeechConfiguration({ modelId, language: 'en-GB', voice: 'english' }, undefined, environment)
    ).toMatchObject({
      status: { status: 'not_installed', reason: 'voice_unavailable' }
    })
  })

  it('never substitutes an unavailable explicit voice or an unrelated language', async () => {
    vi.spyOn(qwen3SpeechDefinition, 'getDefaultVoice').mockResolvedValue(null)
    vi.spyOn(qwen3SpeechDefinition, 'voices').mockResolvedValue([{ id: 'english', name: 'English', locale: 'en-US' }])
    for (const input of [{ voice: 'removed', language: 'en-US' }, { language: 'ja-JP' }]) {
      expect(
        await resolveSpeechConfiguration({ modelId: QWEN3_TTS_MODEL_ID, ...input }, undefined, mlxMac)
      ).toMatchObject({
        ...input,
        status: { status: 'not_installed', reason: 'voice_unavailable' }
      })
    }
  })

  it('preserves an explicit voice language when no separate language was saved', async () => {
    vi.spyOn(qwen3SpeechDefinition, 'voices').mockResolvedValue([{ id: 'chinese', name: 'Chinese', locale: 'zh-CN' }])
    vi.spyOn(qwen3SpeechDefinition, 'status').mockResolvedValue({ status: 'ready' })
    expect(
      await resolveSpeechConfiguration({ modelId: QWEN3_TTS_MODEL_ID, voice: 'chinese' }, undefined, mlxMac)
    ).toMatchObject({
      voice: 'chinese',
      language: 'zh-CN',
      status: { status: 'ready' }
    })
  })

  it('does not return a default after its inspection was cancelled', async () => {
    const controller = new AbortController()
    vi.spyOn(qwen3SpeechDefinition, 'getDefaultVoice').mockImplementation(async () => {
      controller.abort()
      return { id: 'chinese', name: 'Chinese', locale: 'zh-CN' }
    })
    await expect(
      resolveSpeechConfiguration({ modelId: QWEN3_TTS_MODEL_ID, language: 'zh-CN' }, controller.signal, mlxMac)
    ).rejects.toMatchObject({
      name: 'AbortError'
    })
  })
})

describe('multilingual speech voices', () => {
  it('preserves the same voice and the explicitly selected synthesis language', async () => {
    vi.spyOn(qwen3SpeechDefinition, 'status').mockResolvedValue({ status: 'ready' })
    for (const language of ['zh-CN', 'en-US', 'de-DE']) {
      expect(
        await resolveSpeechConfiguration({ modelId: QWEN3_TTS_MODEL_ID, voice: 'vivian', language }, undefined, mlxMac)
      ).toMatchObject({ modelId: QWEN3_TTS_MODEL_ID, voice: 'vivian', language, status: { status: 'ready' } })
    }
  })

  it('reports an unsupported voice-language combination without replacing the choice', async () => {
    expect(
      await resolveSpeechConfiguration(
        { modelId: QWEN3_TTS_MODEL_ID, voice: 'vivian', language: 'ar-SA' },
        undefined,
        mlxMac
      )
    ).toMatchObject({ voice: 'vivian', language: 'ar-SA', status: { reason: 'voice_unavailable' } })
  })

  it('does not infer selected model readiness from another model readiness', async () => {
    vi.spyOn(qwen3SpeechDefinition, 'status').mockResolvedValue({ status: 'not_installed', reason: 'model_required' })
    expect(
      await resolveSpeechConfiguration(
        { modelId: QWEN3_TTS_MODEL_ID, voice: 'vivian', language: 'en-US' },
        undefined,
        mlxMac
      )
    ).toMatchObject({
      modelId: QWEN3_TTS_MODEL_ID,
      voice: 'vivian',
      language: 'en-US',
      status: { reason: 'model_required' }
    })
  })
})
