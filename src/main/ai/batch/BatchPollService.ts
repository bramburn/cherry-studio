import { application } from '@application'
import { batchRequestService } from '@data/services/BatchRequestService'
import { BaseService, DependsOn, Injectable, Phase, ServicePhase } from '@main/core/lifecycle'

/**
 * Durable batch poll driver.
 *
 * One `batch.poll` job is kept active per non-terminal request (idempotency key
 * `batch-poll:<requestId>`). Each job performs one poll; `onSettled` re-enqueues
 * the next one at the request's persisted `next_poll_at`. On startup the service
 * re-arms every non-terminal request so crashed or missed schedule entries are
 * recovered without a second timer.
 */
@Injectable('BatchPollService')
@ServicePhase(Phase.WhenReady)
@DependsOn(['JobManager'])
export class BatchPollService extends BaseService {
  protected override onInit(): void {
    application.get('JobManager').registerHandler('batch.poll', {
      recovery: 'retry',
      defaultConcurrency: 4,
      defaultTimeoutMs: 120_000,
      defaultRetryPolicy: {
        maxAttempts: 1,
        backoff: 'fixed',
        baseDelayMs: 1_000,
        maxDelayMs: 1_000
      },
      async execute(ctx) {
        return batchRequestService.poll(ctx.input.requestId, { force: true })
      },
      onSettled(event) {
        batchRequestService.scheduleNextPoll(event.input.requestId)
      }
    })
  }

  protected override onAllReady(): void {
    batchRequestService.resumePendingPolls()
  }
}
