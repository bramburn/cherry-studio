import type { SettingsSearchEntry } from '../settingsSearch/types'

export const route = '/settings/batch-provider'

export const entries: SettingsSearchEntry[] = [
  {
    anchorId: 'base-url',
    titleKey: 'settings.batch_provider.base_url',
    aliases: ['base url', 'endpoint', 'batch api', '批量接口']
  },
  {
    anchorId: 'batches-path',
    titleKey: 'settings.batch_provider.batches_path',
    aliases: ['batch endpoint', 'batches', '批量路径']
  },
  {
    anchorId: 'files-path',
    titleKey: 'settings.batch_provider.files_path',
    aliases: ['file upload', 'files', '文件路径']
  },
  {
    anchorId: 'default-completion-window',
    titleKey: 'settings.batch_provider.completion_window',
    aliases: ['24h', 'completion window', '完成窗口']
  },
  {
    anchorId: 'api-keys',
    titleKey: 'settings.batch_provider.api_keys',
    aliases: ['api key', 'key', 'secret', '密钥']
  },
  {
    anchorId: 'timeout',
    titleKey: 'settings.batch_provider.timeout',
    aliases: ['timeout', '超时']
  },
  {
    anchorId: 'poll-interval',
    titleKey: 'settings.batch_provider.poll_interval',
    aliases: ['poll interval', 'polling', '轮询间隔']
  },
  {
    anchorId: 'extra-headers',
    titleKey: 'settings.batch_provider.extra_headers',
    aliases: ['headers', 'custom headers', '额外请求头']
  },
  {
    anchorId: 'notes',
    titleKey: 'settings.batch_provider.notes',
    aliases: ['notes', '备注']
  }
]
