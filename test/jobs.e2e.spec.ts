/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { json } from 'express';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

describe('Jobs API (e2e)', () => {
  let app: INestApplication;
  let database: DatabaseService;

  const createdJobIds: string[] = [];

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({
      bodyParser: false,
    });

    app.use(
      json({
        limit: '2mb',
      }),
    );

    app.setGlobalPrefix('api');

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    database = app.get(DatabaseService);

    await app.init();
  });

  afterAll(async () => {
    if (createdJobIds.length > 0) {
      await database.query('DELETE FROM jobs WHERE id = ANY($1::uuid[])', [
        [createdJobIds],
      ]);
    }

    await app.close();
  });

  const validJob = {
    type: 'email.send',
    payload: {
      to: 'test@example.com',
      subject: 'Test email',
      metadata: {
        campaign: 'testing',
      },
    },
    priority: 5,
    maxAttempts: 3,
  };

  describe('POST /api/jobs', () => {
    it('should create a job and return 201', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/jobs')
        .send(validJob)
        .expect(201);

      expect(response.body).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          type: validJob.type,
          payload: validJob.payload,
          status: 'pending',
          priority: 5,
          attempts: 0,
          max_attempts: 3,
        }),
      );

      createdJobIds.push(response.body.id);

      const result = await database.query('SELECT id FROM jobs WHERE id = $1', [
        response.body.id,
      ]);

      expect(result.rowCount).toBe(1);
    });

    it('should reject missing type with 400', async () => {
      const { type, ...invalidJob } = validJob;

      await request(app.getHttpServer())
        .post('/api/jobs')
        .send(invalidJob)
        .expect(400);
    });

    it('should reject missing payload with 400', async () => {
      const { payload, ...invalidJob } = validJob;

      await request(app.getHttpServer())
        .post('/api/jobs')
        .send(invalidJob)
        .expect(400);
    });

    it('should reject string payload with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          payload: 'invalid',
        })
        .expect(400);
    });

    it('should reject array payload with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          payload: ['invalid'],
        })
        .expect(400);
    });

    it('should reject null payload with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          payload: null,
        })
        .expect(400);
    });

    it('should reject negative priority with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          priority: -1,
        })
        .expect(400);
    });

    it('should reject priority above 100 with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          priority: 101,
        })
        .expect(400);
    });

    it('should reject maxAttempts equal to zero with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          maxAttempts: 0,
        })
        .expect(400);
    });

    it('should reject unknown fields with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          unknownField: true,
        })
        .expect(400);
    });

    it('should reject payload larger than 1 MB with 400', async () => {
      const largePayload = {
        data: 'a'.repeat(1024 * 1024),
      };

      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          payload: largePayload,
        })
        .expect(400);
    });

    it('should accept empty object payload', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          payload: {},
        })
        .expect(201);

      createdJobIds.push(response.body.id);
      expect(response.body.payload).toEqual({});
    });

    it('should reject invalid date with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/jobs')
        .send({
          ...validJob,
          runAt: 'not-a-date',
        })
        .expect(400);
    });
  });

  describe('Unknown routes', () => {
    it('should return 404 for unknown endpoint', async () => {
      await request(app.getHttpServer())
        .post('/api/unknown')
        .send({})
        .expect(404);
    });
  });
});
