export interface ClaimedJob {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  status: 'processing';
  priority: number;
  attempts: number;
  max_attempts: number;
  run_at: Date;
  locked_by: string;
  locked_until: Date;
  created_at: Date;
  updated_at: Date;
}

export interface RecoveryResult {
  recovered: number;
  dead: number;
}

export interface FailureResult {
  status: 'pending' | 'dead';
  run_at: Date;
}
