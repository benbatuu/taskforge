import { Injectable } from '@nestjs/common';
import { JobHandler } from './job-handler.interface';

interface NotificationPayload {
  recipient: string;
  message: string;
}

@Injectable()
export class NotificationHandler implements JobHandler<NotificationPayload> {
  readonly type = 'notification.send';

  execute(payload: NotificationPayload, signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
      return Promise.reject(new Error('Job execution aborted.'));
    }

    console.log(
      `Sending notification to ${payload.recipient}: ${payload.message}`,
    );

    return Promise.resolve();
  }
}
