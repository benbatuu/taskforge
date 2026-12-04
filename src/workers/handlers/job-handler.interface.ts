export interface JobHandler<TPayload = Record<string, unknown>> {
  readonly type: string;

  execute(payload: TPayload, signal: AbortSignal): Promise<void>;
}
