/* eslint-disable @typescript-eslint/no-base-to-string */
/* eslint-disable @typescript-eslint/no-misused-promises */
import { Injectable, Logger } from '@nestjs/common';
import { WorkersService } from './worker.service';
import { JobHandlerRegistry } from './handlers/job-handler.registry';
import { ClaimedJob } from './worker.types';

@Injectable()
export class WorkersProcessor {
  private readonly logger = new Logger(WorkersProcessor.name);

  private readonly leaseSeconds = 30;
  private readonly heartbeatIntervalMs = 10_000;

  constructor(
    private readonly workersService: WorkersService,
    private readonly handlerRegistry: JobHandlerRegistry,
  ) {}

  async processJob(job: ClaimedJob): Promise<void> {
    const handler = this.handlerRegistry.get(job.type);

    if (!handler) {
      const errorMessage = `No handler registered for job type: ${job.type}`;

      await this.workersService.failJob(job.id, errorMessage);
      this.logger.error(errorMessage);
      return;
    }

    const controller = new AbortController();

    let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
    let heartbeatPromise: Promise<void> | null = null;
    let ownershipLost = false;

    const stopHeartbeat = (): void => {
      if (heartbeatTimer) {
        clearTimeout(heartbeatTimer);
        heartbeatTimer = undefined;
      }
    };

    const scheduleHeartbeat = (): void => {
      heartbeatTimer = setTimeout(() => {
        heartbeatPromise = runHeartbeat();
      }, this.heartbeatIntervalMs);
    };

    const runHeartbeat = async (): Promise<void> => {
      try {
        const renewed = await this.workersService.heartbeat(
          job.id,
          this.leaseSeconds,
        );

        if (!renewed) {
          ownershipLost = true;
          controller.abort();

          this.logger.warn(`Worker lost ownership of job ${job.id}.`);
          return;
        }
      } catch (error: unknown) {
        ownershipLost = true;
        controller.abort();

        this.logger.error(
          `Heartbeat failed for job ${job.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return;
      }

      if (!controller.signal.aborted && !ownershipLost) {
        scheduleHeartbeat();
      }
    };

    scheduleHeartbeat();

    try {
      await handler.execute(job.payload, controller.signal);

      stopHeartbeat();

      if (heartbeatPromise) {
        await heartbeatPromise;
      }

      if (ownershipLost) {
        this.logger.warn(`Job ${job.id} finished after ownership was lost.`);
        return;
      }

      const completed = await this.workersService.completeJob(job.id);

      if (!completed) {
        this.logger.warn(
          `Job ${job.id} could not be completed because worker ownership was lost.`,
        );
      }
    } catch (error: unknown) {
      stopHeartbeat();

      if (heartbeatPromise) {
        await heartbeatPromise;
      }

      const errorMessage =
        error instanceof Error ? error.message : String(error);

      this.logger.error(`Job ${job.id} failed: ${errorMessage}`);

      if (ownershipLost) {
        return;
      }

      await this.workersService.failJob(job.id, errorMessage);
    } finally {
      stopHeartbeat();
    }
  }
}
