/* eslint-disable @typescript-eslint/no-misused-promises */
/* eslint-disable @typescript-eslint/no-base-to-string */
import { Injectable, Logger } from '@nestjs/common';
import { WorkersService } from './worker.service';
import { WorkersProcessor } from './workers-processor';
import { ClaimedJob } from './worker.types';

@Injectable()
export class WorkersRunner {
  private readonly logger = new Logger(WorkersRunner.name);

  private readonly concurrency = 5;
  private readonly pollIntervalMs = 1000;

  private running = false;
  private loopPromise: Promise<void> | null = null;

  private readonly activeJobs = new Set<Promise<void>>();

  constructor(
    private readonly workersService: WorkersService,
    private readonly processor: WorkersProcessor,
  ) {}

  start(): void {
    if (this.running) {
      return;
    }

    this.running = true;
    this.logger.log('Worker runner started.');

    this.loopPromise = this.runLoop().catch((error: unknown) => {
      this.logger.error(
        `Worker loop crashed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      this.running = false;
    });
  }

  async stop(): Promise<void> {
    if (!this.running && !this.loopPromise) {
      return;
    }

    this.running = false;
    this.logger.log('Worker runner stopping...');

    if (this.loopPromise) {
      await this.loopPromise;
    }

    await Promise.allSettled([...this.activeJobs]);

    this.loopPromise = null;
    this.logger.log('Worker runner stopped.');
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      const availableSlots = this.concurrency - this.activeJobs.size;

      if (availableSlots <= 0) {
        await Promise.race([...this.activeJobs]);
        continue;
      }

      let jobs: ClaimedJob[];

      try {
        jobs = await this.workersService.claimJobs(availableSlots);
      } catch (error: unknown) {
        this.logger.error(
          `Failed to claim jobs: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );

        await this.sleep(this.pollIntervalMs);
        continue;
      }

      // Claim sorgusu çalışırken stop() çağrılmış olabilir.
      // Ancak claim edilmiş işleri yarım bırakmıyoruz:
      // lease süresi içinde işleyip tamamlayacağız.
      for (const job of jobs) {
        this.executeJob(job);
      }

      if (jobs.length === 0) {
        if (this.activeJobs.size > 0) {
          await Promise.race([
            ...this.activeJobs,
            this.sleep(this.pollIntervalMs),
          ]);
        } else {
          await this.sleep(this.pollIntervalMs);
        }
      }
    }
  }

  private executeJob(job: ClaimedJob): void {
    const task = this.processor
      .processJob(job)
      .catch((error: unknown) => {
        this.logger.error(
          `Unexpected error processing job ${job.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      })
      .finally(() => {
        this.activeJobs.delete(task);
      });

    this.activeJobs.add(task);
  }

  private sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
  }
}
