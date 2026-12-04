import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { CreateJobDto } from './dto/create-job.dto';

export interface JobRecord {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  status: string;
  priority: number;
  attempts: number;
  max_attempts: number;
  run_at: Date;
  created_at: Date;
}

@Injectable()
export class JobsService {
  private readonly maxPayloadBytes = 1024 * 1024;

  constructor(private readonly database: DatabaseService) {}

  async create(dto: CreateJobDto): Promise<JobRecord> {
    const payloadJson = JSON.stringify(dto.payload);
    const payloadSize = Buffer.byteLength(payloadJson, 'utf8');

    if (payloadSize > this.maxPayloadBytes) {
      throw new BadRequestException('Payload size must not exceed 1 MB.');
    }

    const result = await this.database.query<JobRecord>(
      `
        INSERT INTO jobs (
          type,
          payload,
          priority,
          max_attempts,
          run_at
        )
        VALUES (
          $1,
          $2::jsonb,
          $3,
          $4,
          COALESCE($5::timestamptz, NOW())
        )
        RETURNING
          id,
          type,
          payload,
          status,
          priority,
          attempts,
          max_attempts,
          run_at,
          created_at
      `,
      [
        dto.type,
        payloadJson,
        dto.priority ?? 0,
        dto.maxAttempts ?? 3,
        dto.runAt ?? null,
      ],
    );

    return result.rows[0];
  }

  async findAll(): Promise<JobRecord[]> {
    const result = await this.database.query<JobRecord>(
      `
        SELECT
          id,
          type,
          payload,
          status,
          priority,
          attempts,
          max_attempts,
          run_at,
          created_at
        FROM jobs
        ORDER BY created_at DESC
      `,
    );

    return result.rows;
  }
}
