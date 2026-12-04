import { Inject, Injectable } from '@nestjs/common';
import { JOB_HANDLERS } from './job-handlers.constants';
import { JobHandler } from './job-handler.interface';

@Injectable()
export class JobHandlerRegistry {
  private readonly handlers = new Map<string, JobHandler>();

  constructor(
    @Inject(JOB_HANDLERS)
    handlers: JobHandler[],
  ) {
    for (const handler of handlers) {
      if (this.handlers.has(handler.type)) {
        throw new Error(
          `Duplicate job handler registered for type: ${handler.type}`,
        );
      }

      this.handlers.set(handler.type, handler);
    }
  }

  get(type: string): JobHandler | undefined {
    return this.handlers.get(type);
  }
}
