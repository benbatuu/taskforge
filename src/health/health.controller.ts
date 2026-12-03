
import {
  Controller,
  Get,
  ServiceUnavailableException,
} from '@nestjs/common';

import {
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { DatabaseService } from '../database/database.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly databaseService: DatabaseService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Check application and database health',
  })
  @ApiResponse({
    status: 200,
    description: 'Application and database are healthy.',
  })
  @ApiResponse({
    status: 503,
    description: 'Database is unavailable.',
  })
  async check() {
    try {
      await this.databaseService.ping();

      return {
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  }

  @Get('live')
  @ApiOperation({
    summary: 'Check whether application process is alive',
  })
  @ApiResponse({
    status: 200,
    description: 'Application process is alive.',
  })
  live() {
    return {
      status: 'alive',
      timestamp: new Date().toISOString(),
    };
  }
}
