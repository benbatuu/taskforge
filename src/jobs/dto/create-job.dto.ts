/* eslint-disable @typescript-eslint/no-unsafe-call */
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateJobDto {
  @ApiProperty({
    example: 'email.send',
    description: 'The registered job handler type.',
    maxLength: 100,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  type: string;

  @ApiProperty({
    example: {
      to: 'user@example.com',
      subject: 'Welcome',
      metadata: {
        campaign: 'onboarding',
      },
    },
    description: 'JSON object containing the job data.',
  })
  @IsObject()
  payload: Record<string, unknown>;

  @ApiPropertyOptional({
    example: 5,
    default: 0,
    description: 'Higher values are processed first.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  priority?: number = 0;

  @ApiPropertyOptional({
    example: 3,
    default: 3,
    description: 'Maximum number of execution attempts.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxAttempts?: number = 3;

  @ApiPropertyOptional({
    example: '2026-12-04T10:00:00.000Z',
    description: 'Scheduled execution time. Defaults to now.',
  })
  @IsOptional()
  @IsDateString()
  runAt?: string;
}
