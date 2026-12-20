import { application } from '@application'
import { loggerService } from '@logger'
import type { IpcEventName } from '@shared/ipc/schemas/ipcSchemas'
import type { EventPayload } from '@shared/ipc/types'

const logger = loggerService.withContext('BatchEvents')

/** Broadcast a typed batch event; notification failure never affects committed writes. */
export function broadcastBatchEvent<E extends IpcEventName>(event: E, payload: EventPayload<E>): void {
  try {
    if (!application.isReady()) return
    application.get('IpcApiService').broadcast(event, payload)
  } catch (error) {
    logger.warn('failed to broadcast batch event', error as Error)
  }
}
