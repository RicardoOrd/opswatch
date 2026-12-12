-- Audit log of the sensitive actions of an organization (audit module, OW-040, T-07): who did what, to what and when.
-- Written in the transaction of the action (an action that rolls back leaves nothing; an entry that cannot be written fails the
-- action) and never edited: the only delete is the purge by age (data-retention.md, 365 days).
-- Additive: an instance of an earlier version that lives next to this one during a deployment does not know the table.
CREATE TABLE audit_log_entries (
    id              uuid        NOT NULL,
    -- No foreign key: the entries outlive the organization, which is deleted logically, until the purge
    organization_id uuid        NOT NULL,
    occurred_at     timestamptz NOT NULL,
    -- No foreign key either: a foreign key with ON DELETE SET NULL would erase who did it if accounts were ever
    -- deleted, which is what the log must keep. Null when there was no user (the owner of a mailbox that confirms)
    actor_user_id   uuid,
    -- The catalog is closed in the application (AuditAction); the database only checks its shape
    action          text        NOT NULL,
    target_type     text        NOT NULL,
    target_id       uuid        NOT NULL,
    -- One record per action. Never a secret, a URL, an email address or a token
    details         jsonb       NOT NULL DEFAULT '{}',
    -- Chosen by the client, up to 64 characters: kept as data, not as proof. Null outside an HTTP request
    request_id      text,
    CONSTRAINT pk_audit_log_entries PRIMARY KEY (id),
    CONSTRAINT ck_audit_log_entries_action CHECK (action ~ '^[a-z]+\.[a-z_]+$'),
    CONSTRAINT ck_audit_log_entries_target_type CHECK (target_type ~ '^[a-z]+$'),
    CONSTRAINT ck_audit_log_entries_details CHECK (jsonb_typeof(details) = 'object'),
    CONSTRAINT ck_audit_log_entries_request_id CHECK (char_length(request_id) <= 64)
);
-- The entries of an organization, newest first, with the id to break the ties of entries of one transaction
CREATE INDEX ix_audit_log_entries_org_occurred ON audit_log_entries (organization_id, occurred_at DESC, id DESC);
-- The purge by age
CREATE INDEX ix_audit_log_entries_occurred ON audit_log_entries (occurred_at);
