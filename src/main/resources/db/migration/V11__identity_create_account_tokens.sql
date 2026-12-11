-- Single-use account tokens (identity module, OW-037): email verification now, password reset later (OW-047).
-- Only the SHA-256 of each token is stored, never the token itself. A token is invalidated by expiring it
-- (expires_at = least(expires_at, now)), so a row is never rewritten into a state the purge cannot recognize.
CREATE TABLE account_tokens (
    id          uuid        PRIMARY KEY,
    user_id     uuid        NOT NULL,
    purpose     text        NOT NULL,
    token_hash  bytea       NOT NULL,
    created_at  timestamptz NOT NULL,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    CONSTRAINT fk_account_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT ck_account_tokens_purpose CHECK (purpose IN ('VERIFY_EMAIL', 'RESET_PASSWORD'))
);

CREATE UNIQUE INDEX ux_account_tokens_token_hash ON account_tokens (token_hash);
-- Invalidating the unused tokens of an account and purpose when a new one is issued
CREATE INDEX ix_account_tokens_user_purpose_unused ON account_tokens (user_id, purpose) WHERE used_at IS NULL;
-- The daily purge: tokens that expired or were used long ago
CREATE INDEX ix_account_tokens_expires_at ON account_tokens (expires_at);
CREATE INDEX ix_account_tokens_used_at ON account_tokens (used_at) WHERE used_at IS NOT NULL;

-- At most one "someone tried to register with your email" notice per account and hour (OW-037). Decided with an
-- INSERT ... ON CONFLICT ... DO UPDATE ... WHERE in the registration transaction, so the limit holds across instances.
-- Not a column of users: the User entity has @Version and Hibernate writes every column.
CREATE TABLE registration_notices (
    user_id     uuid        PRIMARY KEY,
    notified_at timestamptz NOT NULL,
    CONSTRAINT fk_registration_notices_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- Accounts that exist before email verification do not have to verify now
UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;
