
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    type VARCHAR(100) NOT NULL,
    payload JSONB NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    priority INTEGER NOT NULL DEFAULT 0,

    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,

    run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    locked_by UUID,
    locked_until TIMESTAMPTZ,

    last_error TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,

    CONSTRAINT jobs_payload_must_be_object
        CHECK (jsonb_typeof(payload) = 'object'),

    CONSTRAINT jobs_valid_status
        CHECK (
            status IN (
                'pending',
                'processing',
                'completed',
                'failed',
                'dead',
                'cancelled'
            )
        ),

    CONSTRAINT jobs_valid_attempts
        CHECK (
            attempts >= 0
            AND max_attempts > 0
        ),

    CONSTRAINT jobs_valid_lock
        CHECK (
            (status = 'processing'
                AND locked_by IS NOT NULL
                AND locked_until IS NOT NULL)
            OR
            (status <> 'processing'
                AND locked_by IS NULL
                AND locked_until IS NULL)
        )
);



CREATE INDEX idx_jobs_claim
ON jobs (priority DESC, run_at ASC, created_at ASC)
WHERE status = 'pending';

CREATE INDEX idx_jobs_expired_leases
ON jobs (locked_until)
WHERE status = 'processing';

CREATE INDEX idx_jobs_type
ON jobs (type);

CREATE INDEX idx_jobs_created_at
ON jobs (created_at DESC);
