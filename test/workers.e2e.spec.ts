import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { WorkersService } from '../src/workers/worker.service';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  afterEach,
} from '@jest/globals';

describe('WorkersService (integration)', () => {
  let app: INestApplicationContext;
  let database: DatabaseService;
  let workerA: WorkersService;
  let workerB: WorkersService;

  const createdJobIds: string[] = [];

  beforeAll(async () => {
    app = await NestFactory.createApplicationContext(AppModule);

    database = app.get(DatabaseService);

    workerA = new WorkersService(database);
    workerB = new WorkersService(database);
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    if (createdJobIds.length > 0) {
      await database.query('DELETE FROM jobs WHERE id = ANY($1::uuid[])', [
        createdJobIds,
      ]);

      createdJobIds.length = 0;
    }
  });

  async function createJob(options?: {
    priority?: number;
    maxAttempts?: number;
    attempts?: number;
    runAt?: Date;
  }): Promise<string> {
    const result = await database.query<{ id: string }>(
      `
        INSERT INTO jobs (
          type,
          payload,
          priority,
          max_attempts,
          attempts,
          run_at
        )
        VALUES (
          $1,
          $2::jsonb,
          $3,
          $4,
          $5,
          COALESCE($6::timestamptz, NOW())
        )
        RETURNING id
      `,
      [
        'test.job',
        JSON.stringify({ test: true }),
        options?.priority ?? 0,
        options?.maxAttempts ?? 3,
        options?.attempts ?? 0,
        options?.runAt?.toISOString() ?? null,
      ],
    );

    const id = result.rows[0].id;
    createdJobIds.push(id);

    return id;
  }

  it('should claim an eligible pending job', async () => {
    const jobId = await createJob();

    const claimedJobs = await workerA.claimJobs(1, 30);

    expect(claimedJobs).toHaveLength(1);
    expect(claimedJobs[0].id).toBe(jobId);
    expect(claimedJobs[0].status).toBe('processing');
    expect(claimedJobs[0].locked_by).toBe(workerA.getWorkerId());
    expect(claimedJobs[0].attempts).toBe(1);
    expect(claimedJobs[0].locked_until).toBeInstanceOf(Date);
  });

  it('should return an empty array when no eligible job exists', async () => {
    const claimedJobs = await workerA.claimJobs();

    expect(claimedJobs).toEqual([]);
  });

  it('should respect the batch size', async () => {
    await createJob({ priority: 100 });
    await createJob({ priority: 99 });
    await createJob({ priority: 98 });

    const claimedJobs = await workerA.claimJobs(2);

    expect(claimedJobs).toHaveLength(2);
  });

  it('should claim jobs in priority order', async () => {
    const lowPriorityId = await createJob({ priority: 10 });
    const highPriorityId = await createJob({ priority: 100 });
    const mediumPriorityId = await createJob({ priority: 50 });

    const claimedJobs = await workerA.claimJobs(3);

    expect(claimedJobs.map((job) => job.id)).toEqual([
      highPriorityId,
      mediumPriorityId,
      lowPriorityId,
    ]);
  });

  it('should not claim jobs scheduled for the future', async () => {
    const futureJobId = await createJob({
      runAt: new Date(Date.now() + 60_000),
    });

    const claimedJobs = await workerA.claimJobs();

    expect(claimedJobs.map((job) => job.id)).not.toContain(futureJobId);
  });

  it('should not claim jobs that exhausted their attempts', async () => {
    const exhaustedJobId = await createJob({
      maxAttempts: 3,
      attempts: 3,
    });

    const claimedJobs = await workerA.claimJobs();

    expect(claimedJobs.map((job) => job.id)).not.toContain(exhaustedJobId);
  });

  it('should not claim a job that is already processing', async () => {
    const jobId = await createJob();

    const firstClaim = await workerA.claimJobs(1);

    expect(firstClaim[0].id).toBe(jobId);

    const secondClaim = await workerB.claimJobs();

    expect(secondClaim.map((job) => job.id)).not.toContain(jobId);
  });

  it('should not allow two workers to claim the same job', async () => {
    const jobA = await createJob({ priority: 100 });
    const jobB = await createJob({ priority: 100 });

    const [resultA, resultB] = await Promise.all([
      workerA.claimJobs(1),
      workerB.claimJobs(1),
    ]);

    const claimedIds = [
      ...resultA.map((job) => job.id),
      ...resultB.map((job) => job.id),
    ];

    expect(claimedIds).toHaveLength(2);
    expect(new Set(claimedIds).size).toBe(2);
    expect(claimedIds).toContain(jobA);
    expect(claimedIds).toContain(jobB);

    expect(
      resultA.every((job) => job.locked_by === workerA.getWorkerId()),
    ).toBe(true);

    expect(
      resultB.every((job) => job.locked_by === workerB.getWorkerId()),
    ).toBe(true);
  });

  it('should reject an invalid batch size', async () => {
    await expect(workerA.claimJobs(0)).rejects.toThrow(RangeError);
    await expect(workerA.claimJobs(101)).rejects.toThrow(RangeError);
    await expect(workerA.claimJobs(1.5)).rejects.toThrow(RangeError);
  });

  it('should reject an invalid lease duration', async () => {
    await expect(workerA.claimJobs(1, 0)).rejects.toThrow(RangeError);
    await expect(workerA.claimJobs(1, 3601)).rejects.toThrow(RangeError);
  });

  it('should extend the lease for the owning worker', async () => {
    const jobId = await createJob();

    const [claimedJob] = await workerA.claimJobs(1, 30);

    expect(claimedJob.id).toBe(jobId);

    const originalLease = claimedJob.locked_until;

    const heartbeatResult = await workerA.heartbeat(jobId, 60);

    expect(heartbeatResult).toBe(true);

    const result = await database.query<{ locked_until: Date }>(
      `
      SELECT locked_until
      FROM jobs
      WHERE id = $1
    `,
      [jobId],
    );

    expect(result.rows[0].locked_until.getTime()).toBeGreaterThan(
      originalLease.getTime(),
    );
  });

  it('should not allow another worker to extend the lease', async () => {
    const jobId = await createJob();

    await workerA.claimJobs(1, 30);

    const heartbeatResult = await workerB.heartbeat(jobId, 60);

    expect(heartbeatResult).toBe(false);
  });

  it('should not extend an expired lease', async () => {
    const jobId = await createJob();

    await workerA.claimJobs(1, 30);

    await database.query(
      `
      UPDATE jobs
      SET locked_until = NOW() - INTERVAL '1 second'
      WHERE id = $1
    `,
      [jobId],
    );

    const heartbeatResult = await workerA.heartbeat(jobId, 60);

    expect(heartbeatResult).toBe(false);
  });

  it('should reject an invalid heartbeat lease duration', async () => {
    await expect(
      workerA.heartbeat('00000000-0000-0000-0000-000000000001', 0),
    ).rejects.toThrow(RangeError);

    await expect(
      workerA.heartbeat('00000000-0000-0000-0000-000000000001', 3601),
    ).rejects.toThrow(RangeError);
  });

  it('should recover an expired job when attempts remain', async () => {
    const jobId = await createJob({
      maxAttempts: 3,
      attempts: 1,
    });

    await workerA.claimJobs(1, 30);

    await database.query(
      `
      UPDATE jobs
      SET locked_until = NOW() - INTERVAL '1 second'
      WHERE id = $1
    `,
      [jobId],
    );

    const recovery = await workerA.recoverExpiredJobs();

    expect(recovery.recovered).toBe(1);
    expect(recovery.dead).toBe(0);

    const result = await database.query<{
      status: string;
      locked_by: string | null;
      locked_until: Date | null;
    }>(
      `
      SELECT status, locked_by, locked_until
      FROM jobs
      WHERE id = $1
    `,
      [jobId],
    );

    expect(result.rows[0].status).toBe('pending');
    expect(result.rows[0].locked_by).toBeNull();
    expect(result.rows[0].locked_until).toBeNull();
  });

  it('should move an expired job to dead when attempts are exhausted', async () => {
    const jobId = await createJob({
      maxAttempts: 1,
      attempts: 0,
    });

    await workerA.claimJobs(1, 30);

    await database.query(
      `
      UPDATE jobs
      SET locked_until = NOW() - INTERVAL '1 second'
      WHERE id = $1
    `,
      [jobId],
    );

    const recovery = await workerA.recoverExpiredJobs();

    expect(recovery.recovered).toBe(0);
    expect(recovery.dead).toBe(1);

    const result = await database.query<{
      status: string;
      locked_by: string | null;
      locked_until: Date | null;
      last_error: string | null;
    }>(
      `
      SELECT status, locked_by, locked_until, last_error
      FROM jobs
      WHERE id = $1
    `,
      [jobId],
    );

    expect(result.rows[0].status).toBe('dead');
    expect(result.rows[0].locked_by).toBeNull();
    expect(result.rows[0].locked_until).toBeNull();
    expect(result.rows[0].last_error).toBe('Worker lease expired.');
  });

  it('should not recover a job with a valid lease', async () => {
    const jobId = await createJob();

    await workerA.claimJobs(1, 30);

    const recovery = await workerA.recoverExpiredJobs();

    expect(recovery.recovered).toBe(0);
    expect(recovery.dead).toBe(0);

    const result = await database.query<{ status: string }>(
      'SELECT status FROM jobs WHERE id = $1',
      [jobId],
    );

    expect(result.rows[0].status).toBe('processing');
  });

  it('should respect the recovery batch size', async () => {
    const jobIdA = await createJob();
    const jobIdB = await createJob();
    const jobIdC = await createJob();

    await workerA.claimJobs(3, 30);

    await database.query(
      `
      UPDATE jobs
      SET locked_until = NOW() - INTERVAL '1 second'
      WHERE id = ANY($1::uuid[])
    `,
      [[jobIdA, jobIdB, jobIdC]],
    );

    const recovery = await workerA.recoverExpiredJobs(2);

    expect(recovery.recovered).toBe(2);
    expect(recovery.dead).toBe(0);

    const result = await database.query<{ count: number }>(
      `
      SELECT COUNT(*)::int AS count
      FROM jobs
      WHERE id = ANY($1::uuid[])
        AND status = 'pending'
    `,
      [[jobIdA, jobIdB, jobIdC]],
    );

    expect(result.rows[0].count).toBe(2);
  });

  it('should not recover the same job twice in concurrent calls', async () => {
    const jobId = await createJob();

    await workerA.claimJobs(1, 30);

    await database.query(
      `
      UPDATE jobs
      SET locked_until = NOW() - INTERVAL '1 second'
      WHERE id = $1
    `,
      [jobId],
    );

    const [resultA, resultB] = await Promise.all([
      workerA.recoverExpiredJobs(),
      workerB.recoverExpiredJobs(),
    ]);

    const totalRecovered = resultA.recovered + resultB.recovered;
    const totalDead = resultA.dead + resultB.dead;

    expect(totalRecovered + totalDead).toBe(1);
  });

  it('should recover expired jobs safely with concurrent workers', async () => {
    const jobIds: string[] = [];

    for (let i = 0; i < 10; i++) {
      jobIds.push(
        await createJob({
          maxAttempts: 3,
          attempts: 1,
        }),
      );
    }

    // Test job'larını doğrudan expired processing durumuna alıyoruz.
    // Böylece claimJobs'ın başka job seçmesi riskini ortadan kaldırıyoruz.
    await database.query(
      `
      UPDATE jobs
      SET
        status = 'processing',
        locked_by = $2::uuid,
        locked_until = NOW() - INTERVAL '1 minute'
      WHERE id = ANY($1::uuid[])
    `,
      [jobIds, workerA.getWorkerId()],
    );

    const [resultA, resultB] = await Promise.all([
      workerA.recoverExpiredJobs(10),
      workerB.recoverExpiredJobs(10),
    ]);

    // İki recovery çağrısının toplam sonucu 10 olmalı.
    expect(resultA.recovered + resultB.recovered).toBe(10);

    expect(resultA.dead + resultB.dead).toBe(0);

    const result = await database.query<{
      id: string;
      status: string;
      locked_by: string | null;
      locked_until: Date | null;
    }>(
      `
      SELECT id, status, locked_by, locked_until
      FROM jobs
      WHERE id = ANY($1::uuid[])
    `,
      [jobIds],
    );

    expect(result.rows).toHaveLength(10);

    for (const job of result.rows) {
      expect(job.status).toBe('pending');
      expect(job.locked_by).toBeNull();
      expect(job.locked_until).toBeNull();
    }
  });

  it('should skip rows locked by another transaction during recovery', async () => {
    const jobIds: string[] = [];

    for (let i = 0; i < 3; i++) {
      jobIds.push(
        await createJob({
          maxAttempts: 3,
          attempts: 1,
        }),
      );
    }

    await database.query(
      `
      UPDATE jobs
      SET
        status = 'processing',
        locked_by = $2::uuid,
        locked_until = NOW() - INTERVAL '1 minute'
      WHERE id = ANY($1::uuid[])
    `,
      [jobIds, workerA.getWorkerId()],
    );

    const client = await database.getClient();

    try {
      await client.query('BEGIN');

      // İlk iki job'ın satır kilidini transaction boyunca tut.
      await client.query(
        `
        SELECT id
        FROM jobs
        WHERE id = ANY($1::uuid[])
        FOR UPDATE
      `,
        [[jobIds[0], jobIds[1]]],
      );

      // Başka bir connection üzerinden recovery çalıştır.
      // Kilitli iki job atlanmalı, üçüncü job kurtarılmalı.
      const firstRecovery = await workerB.recoverExpiredJobs(10);

      expect(firstRecovery.recovered).toBe(1);
      expect(firstRecovery.dead).toBe(0);

      // Kilitleri serbest bırak.
      await client.query('COMMIT');

      // Şimdi daha önce kilitli olan iki job da kurtarılabilmeli.
      const secondRecovery = await workerA.recoverExpiredJobs(10);

      expect(secondRecovery.recovered).toBe(2);
      expect(secondRecovery.dead).toBe(0);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  it('should schedule a failed job for retry with exponential backoff', async () => {
    const jobId = await createJob({
      maxAttempts: 3,
    });

    await workerA.claimJobs(1, 30);

    const result = await workerA.failJob(
      jobId,
      'Temporary API failure',
      5,
      300,
    );

    expect(result).not.toBeNull();
    expect(result?.status).toBe('pending');

    const databaseResult = await database.query<{
      status: string;
      attempts: number;
      run_at: Date;
      locked_by: string | null;
      locked_until: Date | null;
      last_error: string;
    }>(
      `
      SELECT
        status,
        attempts,
        run_at,
        locked_by,
        locked_until,
        last_error
      FROM jobs
      WHERE id = $1
    `,
      [jobId],
    );

    const job = databaseResult.rows[0];

    expect(job.status).toBe('pending');
    expect(job.attempts).toBe(1);
    expect(job.run_at.getTime()).toBeGreaterThan(Date.now());
    expect(job.locked_by).toBeNull();
    expect(job.locked_until).toBeNull();
    expect(job.last_error).toBe('Temporary API failure');
  });

  it('should move a job to dead when attempts are exhausted', async () => {
    const jobId = await createJob({
      maxAttempts: 3,
      attempts: 2,
    });

    await workerA.claimJobs(1, 30);

    const result = await workerA.failJob(jobId, 'Final attempt failed');

    expect(result?.status).toBe('dead');

    const databaseResult = await database.query<{
      status: string;
      attempts: number;
      locked_by: string | null;
      locked_until: Date | null;
    }>(
      `
      SELECT status, attempts, locked_by, locked_until
      FROM jobs
      WHERE id = $1
    `,
      [jobId],
    );

    expect(databaseResult.rows[0].status).toBe('dead');
    expect(databaseResult.rows[0].attempts).toBe(3);
    expect(databaseResult.rows[0].locked_by).toBeNull();
    expect(databaseResult.rows[0].locked_until).toBeNull();
  });

  it('should not allow another worker to fail a job', async () => {
    const jobId = await createJob();

    await workerA.claimJobs(1, 30);

    const result = await workerB.failJob(jobId, 'Unauthorized failure');

    expect(result).toBeNull();
  });

  it('should reject invalid backoff configuration', async () => {
    const jobId = '00000000-0000-0000-0000-000000000001';

    await expect(workerA.failJob(jobId, 'Error', 0, 300)).rejects.toThrow(
      RangeError,
    );

    await expect(workerA.failJob(jobId, 'Error', 10, 5)).rejects.toThrow(
      RangeError,
    );

    await expect(workerA.failJob(jobId, 'Error', 5, 90000)).rejects.toThrow(
      RangeError,
    );

    await expect(workerA.failJob(jobId, '   ')).rejects.toThrow(RangeError);
  });
});
