import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { WorkersService } from './worker.service';
import { JobHandlerRegistry } from './handlers/job-handler.registry';
import { JOB_HANDLERS } from './handlers/job-handlers.constants';
import { NotificationHandler } from './handlers/notification-handler';
import { WorkersProcessor } from './workers-processor';
import { WorkersRunner } from './workers.runner';

@Module({
  imports: [DatabaseModule],
  providers: [
    WorkersService,
    JobHandlerRegistry,
    NotificationHandler,
    WorkersProcessor,
    WorkersRunner,
    {
      provide: JOB_HANDLERS,
      useFactory: (notificationHandler: NotificationHandler) => [
        notificationHandler,
      ],
      inject: [NotificationHandler],
    },
  ],
  exports: [WorkersService, JobHandlerRegistry, WorkersRunner],
})
export class WorkersModule {}
