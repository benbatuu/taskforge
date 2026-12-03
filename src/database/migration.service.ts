import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PoolClient } from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseService } from './database.service';

@Injectable()
export class MigrationService {
  private readonly logger = new Logger(MigrationService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  async runMigrations(): Promise<void> {
    const client = await this.database.getClient();

    try {
      await client.query('BEGIN');

      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('taskforge_migrations'))",
      );

      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version VARCHAR(255) PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      const result = await client.query<{ version: string }>(
        'SELECT version FROM schema_migrations',
      );

      const appliedVersions = new Set(result.rows.map((row) => row.version));

      const migrationsDirectory = join(
        process.cwd(),
        'src',
        'database',
        'migrations',
      );

      const files = (await readdir(migrationsDirectory))
        .filter((file) => file.endsWith('.sql'))
        .sort();

      for (const file of files) {
        const version = file.replace(/\.sql$/, '');

        if (appliedVersions.has(version)) {
          this.logger.debug(`Skipping migration: ${version}`);
          continue;
        }

        const sql = await readFile(join(migrationsDirectory, file), 'utf8');

        await client.query(sql);

        await client.query(
          'INSERT INTO schema_migrations (version) VALUES ($1)',
          [version],
        );

        this.logger.log(`Applied migration: ${version}`);
      }

      await client.query('COMMIT');
    } catch (error) {
      await this.rollback(client);
      this.logger.error('Migration failed', error);
      throw error;
    } finally {
      client.release();
    }
  }

  private async rollback(client: PoolClient): Promise<void> {
    try {
      await client.query('ROLLBACK');
    } catch (error) {
      this.logger.error('Migration rollback failed', error);
    }
  }
}
