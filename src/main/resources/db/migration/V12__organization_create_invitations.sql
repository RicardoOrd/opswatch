-- Invitations to join an organization (organization module, OW-038). They replace adding a member by email: the person
-- invited accepts with their own account, and whether an email has an account is never revealed.
-- Only the SHA-256 of the token is stored, never the token. token_hash is null until the first send and again after a
-- resend, until the new email goes out: a null hash is how the token of the previous email stops working.
-- Pending = neither accepted nor revoked. An expired invitation stays pending until someone resends or revokes it; the
-- quota counts only the ones that have not expired.
CREATE TABLE invitations (
    id              uuid        PRIMARY KEY,
    organization_id uuid        NOT NULL,
    email           text        NOT NULL,
    role            text        NOT NULL,
    token_hash      bytea,
    invited_by      uuid        NOT NULL,
    created_at      timestamptz NOT NULL,
    expires_at      timestamptz NOT NULL,
    accepted_at     timestamptz,
    accepted_by     uuid,
    revoked_at      timestamptz,
    revoked_by      uuid,
    CONSTRAINT fk_invitations_organization FOREIGN KEY (organization_id) REFERENCES organizations (id),
    CONSTRAINT fk_invitations_invited_by FOREIGN KEY (invited_by) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_invitations_accepted_by FOREIGN KEY (accepted_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_invitations_revoked_by FOREIGN KEY (revoked_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT ck_invitations_email CHECK (char_length(email) BETWEEN 3 AND 254),
    CONSTRAINT ck_invitations_role CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER', 'VIEWER')),
    CONSTRAINT ck_invitations_not_accepted_and_revoked CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);

-- One pending invitation per organization and email. It also serves the listing of the pending ones of an organization
CREATE UNIQUE INDEX ux_invitations_pending ON invitations (organization_id, email)
    WHERE accepted_at IS NULL AND revoked_at IS NULL;
-- Accepting finds the invitation by the hash of its token
CREATE UNIQUE INDEX ux_invitations_token_hash ON invitations (token_hash);
-- The daily purge: invitations that expired, were accepted or were revoked long ago
CREATE INDEX ix_invitations_expires_at ON invitations (expires_at);
CREATE INDEX ix_invitations_accepted_at ON invitations (accepted_at) WHERE accepted_at IS NOT NULL;
CREATE INDEX ix_invitations_revoked_at ON invitations (revoked_at) WHERE revoked_at IS NOT NULL;
