/* eslint-disable @typescript-eslint/no-unsafe-call */
import { Body, Controller, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JobRecord, JobsService } from './jobs.service';
import { CreateJobDto } from './dto/create-job.dto';

@ApiTags('Jobs')
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a new background job',
  })
  @ApiCreatedResponse({
    description: 'Job successfully created.',
  })
  async create(@Body() dto: CreateJobDto): Promise<JobRecord> {
    return this.jobsService.create(dto);
  }

  async findAll(): Promise<JobRecord[]> {
    return this.jobsService.findAll();
  }
}
