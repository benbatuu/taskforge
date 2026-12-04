import { WorkersRunner } from '../src/workers/workers.runner';
import { WorkersService } from '../src/workers/worker.service';
import { WorkersProcessor } from '../src/workers/workers-processor';
import { ClaimedJob } from '../src/workers/worker.types';
import {
  describe,
  expect,
  it,
  afterEach,
  jest,
  beforeEach,
} from '@jest/globals';

function createJob(id: string): ClaimedJob {
  return {
    id,
    type: 'notification.send',
    payload: {
      recipient: 'test@example.com',
      message: 'Hello',
    },
    status: 'processing',
    priority: 0,
    attempts: 1,
    max_attempts: 3,
    run_at: new Date(),
    locked_by: '00000000-0000-4000-8000-000000000001',
    locked_until: new Date(Date.now() + 30_000),
    created_at: new Date(),
    updated_at: new Date(),
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;

  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
}

describe('WorkersRunner', () => {
  let runner: WorkersRunner;
  let claimJobs: jest.Mock<(limit: number) => Promise<ClaimedJob[]>>;
  let processJob: jest.Mock<(job: ClaimedJob) => Promise<void>>;

  beforeEach(() => {
    jest.useFakeTimers();

    claimJobs = jest.fn<(limit: number) => Promise<ClaimedJob[]>>();
    processJob = jest.fn<(job: ClaimedJob) => Promise<void>>();

    const workersService = {
      claimJobs,
    } as unknown as WorkersService;

    const workersProcessor = {
      processJob,
    } as unknown as WorkersProcessor;

    runner = new WorkersRunner(workersService, workersProcessor);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('start', () => {
    it('should start the runner only once', async () => {
      claimJobs.mockResolvedValue([]);

      runner.start();
      runner.start();

      await flushMicrotasks();

      expect(claimJobs).toHaveBeenCalledTimes(1);
      expect(claimJobs).toHaveBeenCalledWith(5);

      const stopping = runner.stop();

      jest.advanceTimersByTime(1000);
      await stopping;
    });
  });

  describe('concurrency', () => {
    it('should not exceed the concurrency limit of 5', async () => {
      const jobs = Array.from({ length: 5 }, (_, index) =>
        createJob(`job-${index + 1}`),
      );

      const executions = jobs.map(() => deferred<void>());

      claimJobs.mockResolvedValueOnce(jobs).mockResolvedValue([]);

      processJob.mockImplementation((job: ClaimedJob) => {
        const index = jobs.findIndex((item) => item.id === job.id);
        return executions[index].promise;
      });

      runner.start();

      await flushMicrotasks();

      expect(claimJobs).toHaveBeenCalledTimes(1);
      expect(claimJobs).toHaveBeenCalledWith(5);
      expect(processJob).toHaveBeenCalledTimes(5);

      // All five slots are occupied.
      // Runner must not claim another batch.
      await flushMicrotasks();

      expect(claimJobs).toHaveBeenCalledTimes(1);

      // Finish one job.
      executions[0].resolve(undefined);

      await flushMicrotasks();

      // Only one slot became available.
      expect(claimJobs).toHaveBeenCalledWith(1);

      // Finish the remaining jobs.
      for (const execution of executions) {
        execution.resolve(undefined);
      }

      await flushMicrotasks();

      const stopping = runner.stop();

      jest.advanceTimersByTime(1000);
      await stopping;
    });
  });

  describe('shutdown', () => {
    it('should process already claimed jobs when stop is called during claiming', async () => {
      const claimExecution = deferred<ClaimedJob[]>();
      const jobExecution = deferred<void>();

      claimJobs.mockReturnValue(claimExecution.promise);
      processJob.mockReturnValue(jobExecution.promise);

      runner.start();

      await flushMicrotasks();

      expect(claimJobs).toHaveBeenCalledTimes(1);

      // Stop while the database claim query is still running.
      const stopping = runner.stop();

      // The query returns a job that has already been claimed.
      claimExecution.resolve([createJob('job-1')]);

      await flushMicrotasks();

      // The claimed job must still be processed.
      expect(processJob).toHaveBeenCalledTimes(1);

      jobExecution.resolve(undefined);

      await stopping;
    });
  });

  describe('polling', () => {
    it('should retry claiming jobs after a claim error', async () => {
      claimJobs
        .mockRejectedValueOnce(new Error('Database unavailable'))
        .mockResolvedValue([]);

      runner.start();

      await flushMicrotasks();

      expect(claimJobs).toHaveBeenCalledTimes(1);

      // Advance the polling interval.
      jest.advanceTimersByTime(1000);

      await flushMicrotasks();

      expect(claimJobs).toHaveBeenCalledTimes(2);

      const stopping = runner.stop();

      jest.advanceTimersByTime(1000);
      await stopping;
    });
  });
});
