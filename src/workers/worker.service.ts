import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { ClaimedJob, FailureResult, RecoveryResult } from './worker.types';

@Injectable()
export class WorkersService {
  private readonly workerId = randomUUID();

  constructor(private readonly database: DatabaseService) {}

  async claimJobs(batchSize = 5, leaseSeconds = 30): Promise<ClaimedJob[]> {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
      throw new RangeError('Batch size must be between 1 and 100.');
    }

    if (
      !Number.isInteger(leaseSeconds) ||
      leaseSeconds < 1 ||
      leaseSeconds > 3600
    ) {
      throw new RangeError(
        'Lease duration must be between 1 and 3600 seconds.',
      );
    }

    const result = await this.database.query<ClaimedJob>(
      `
        WITH picked_jobs AS (
          SELECT j.id FROM jobs AS j 
            WHERE j.status = 'pending'
                AND j.run_at <= NOW()
                AND j.attempts < j.max_attempts
            ORDER BY
                j.priority DESC,
                j.run_at ASC,
                j.created_at ASC
            LIMIT $2
            FOR UPDATE OF j SKIP LOCKED
        ),
        claimed_jobs AS (
          UPDATE jobs AS j
          SET
            status = 'processing',
            locked_by = $1::uuid,
            locked_until = NOW() + ($3::int * INTERVAL '1 second'),
            attempts = j.attempts + 1,
            updated_at = NOW()
          FROM picked_jobs
          WHERE j.id = picked_jobs.id
          RETURNING
            j.id,
            j.type,
            j.payload,
            j.status,
            j.priority,
            j.attempts,
            j.max_attempts,
            j.run_at,
            j.locked_by,
            j.locked_until,
            j.created_at,
            j.updated_at
        )
        SELECT *
        FROM claimed_jobs
        ORDER BY priority DESC, run_at ASC, created_at ASC
      `,
      [this.workerId, batchSize, leaseSeconds],
    );

    return result.rows;
  }

  getWorkerId(): string {
    return this.workerId;
  }

  async heartbeat(jobId: string, leaseSeconds = 30): Promise<boolean> {
    if (
      !Number.isInteger(leaseSeconds) ||
      leaseSeconds < 1 ||
      leaseSeconds > 3600
    ) {
      throw new RangeError(
        'Lease duration must be between 1 and 3600 seconds.',
      );
    }

    const result = await this.database.query(
      `
      UPDATE jobs
      SET
        locked_until = NOW() + ($2::int * INTERVAL '1 second'),
        updated_at = NOW()
      WHERE id = $1::uuid
        AND status = 'processing'
        AND locked_by = $3::uuid
        AND locked_until > NOW()
    `,
      [jobId, leaseSeconds, this.workerId],
    );

    return result.rowCount === 1;
  }

  async recoverExpiredJobs(batchSize = 100): Promise<RecoveryResult> {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
      throw new RangeError('Recovery batch size must be between 1 and 1000.');
    }

    const result = await this.database.query<RecoveryResult>(
      `
      WITH expired_jobs AS (
        SELECT j.id
        FROM jobs AS j
        WHERE j.status = 'processing'
          AND j.locked_until <= NOW()
        ORDER BY j.locked_until ASC
        LIMIT $1
        FOR UPDATE OF j SKIP LOCKED
      ),
      recovered_jobs AS (
        UPDATE jobs AS j
        SET
          status = CASE
            WHEN j.attempts < j.max_attempts THEN 'pending'
            ELSE 'dead'
          END,
          locked_by = NULL,
          locked_until = NULL,
          last_error = 'Worker lease expired.',
          updated_at = NOW()
        FROM expired_jobs
        WHERE j.id = expired_jobs.id
        RETURNING j.status
      )
      SELECT
        COUNT(*) FILTER (WHERE status = 'pending')::int AS recovered,
        COUNT(*) FILTER (WHERE status = 'dead')::int AS dead
      FROM recovered_jobs
    `,
      [batchSize],
    );

    return result.rows[0];
  }

  async failJob(
    jobId: string,
    errorMessage: string,
    baseDelaySeconds = 5,
    maxDelaySeconds = 300,
  ): Promise<FailureResult | null> {
    if (
      !Number.isInteger(baseDelaySeconds) ||
      baseDelaySeconds < 1 ||
      baseDelaySeconds > 3600
    ) {
      throw new RangeError('Base delay must be between 1 and 3600 seconds.');
    }

    if (
      !Number.isInteger(maxDelaySeconds) ||
      maxDelaySeconds < baseDelaySeconds ||
      maxDelaySeconds > 86400
    ) {
      throw new RangeError(
        'Max delay must be between base delay and 86400 seconds.',
      );
    }

    if (!errorMessage.trim() || errorMessage.length > 10000) {
      throw new RangeError(
        'Error message must contain between 1 and 10000 characters.',
      );
    }

    const result = await this.database.query<FailureResult>(
      `
      UPDATE jobs
      SET
        status = CASE
          WHEN attempts < max_attempts THEN 'pending'
          ELSE 'dead'
        END,
        run_at = CASE
          WHEN attempts < max_attempts THEN
            NOW() + (
              LEAST(
                $2::double precision *
                POWER(2::double precision, GREATEST(attempts - 1, 0)),
                $3::double precision
              ) * INTERVAL '1 second'
            )
          ELSE run_at
        END,
        locked_by = NULL,
        locked_until = NULL,
        last_error = $4,
        updated_at = NOW()
      WHERE id = $1::uuid
        AND status = 'processing'
        AND locked_by = $5::uuid
        AND locked_until > NOW()
      RETURNING status, run_at
    `,
      [jobId, baseDelaySeconds, maxDelaySeconds, errorMessage, this.workerId],
    );

    return result.rows[0] ?? null;
  }

  async completeJob(jobId: string): Promise<boolean> {
    const result = await this.database.query(
      `
      UPDATE jobs
      SET
        status = 'completed',
        completed_at = NOW(),
        locked_by = NULL,
        locked_until = NULL,
        updated_at = NOW()
      WHERE id = $1::uuid
        AND status = 'processing'
        AND locked_by = $2::uuid
        AND locked_until > NOW()
    `,
      [jobId, this.workerId],
    );

    return result.rowCount === 1;
  }
}
