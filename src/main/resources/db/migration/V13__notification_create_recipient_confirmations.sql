-- Confirmation of the recipients of the email channels (notification module, OW-046, T-35): a channel only sends notices to
-- an address that agreed to receive them, or to a verified member of the organization (which is worked out when it sends,
-- never stored). One confirmation per organization and address, shared by every channel of the organization.
-- The address is stored encrypted by SecretCipher with recipient_confirmations.address:<id> as associated data, and
-- looked up by a keyed fingerprint (HMAC-SHA256, opswatch.security.fingerprint.key), never by a plain hash.
-- Only the SHA-256 of the token is stored, never the token. token_hash is null until the first send and again after a new
-- request, until the new email goes out: a null hash is how the token of the previous email stops working.
CREATE TABLE recipient_confirmations (
    id                  uuid        PRIMARY KEY,
    organization_id     uuid        NOT NULL,
    address_fingerprint bytea       NOT NULL,
    address_ciphertext  bytea       NOT NULL,
    -- PENDING or CONFIRMED. OW-049 adds OPTED_OUT
    status              text        NOT NULL DEFAULT 'PENDING',
    token_hash          bytea,
    -- The last time a confirmation was asked for: at most one request per address and organization every 24 hours, and
    -- the hourly budget of an organization and of a user is counted on it
    requested_at        timestamptz,
    requested_by        uuid,
    expires_at          timestamptz,
    confirmed_at        timestamptz,
    created_at          timestamptz NOT NULL,
    CONSTRAINT fk_recipient_confirmations_organization FOREIGN KEY (organization_id) REFERENCES organizations (id),
    CONSTRAINT fk_recipient_confirmations_requested_by FOREIGN KEY (requested_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT ck_recipient_confirmations_status CHECK (status IN ('PENDING', 'CONFIRMED')),
    CONSTRAINT ck_recipient_confirmations_confirmed CHECK (status <> 'CONFIRMED' OR confirmed_at IS NOT NULL)
);

-- One confirmation per organization and address
CREATE UNIQUE INDEX ux_recipient_confirmations_address ON recipient_confirmations (organization_id, address_fingerprint);
-- Confirming finds the row by the hash of its token
CREATE UNIQUE INDEX ux_recipient_confirmations_token_hash ON recipient_confirmations (token_hash);
-- The hourly budget of an organization and of a user, counted on the requests in the period
CREATE INDEX ix_recipient_confirmations_org_requested ON recipient_confirmations (organization_id, requested_at);
CREATE INDEX ix_recipient_confirmations_user_requested ON recipient_confirmations (requested_by, requested_at);

-- Which channels use which confirmation. It answers whether anything still uses an address without decrypting the
-- configuration of every channel: the purge deletes the confirmations that no channel references
CREATE TABLE channel_recipients (
    channel_id      uuid NOT NULL,
    confirmation_id uuid NOT NULL,
    PRIMARY KEY (channel_id, confirmation_id),
    CONSTRAINT fk_channel_recipients_channel FOREIGN KEY (channel_id)
        REFERENCES notification_channels (id) ON DELETE CASCADE,
    CONSTRAINT fk_channel_recipients_confirmation FOREIGN KEY (confirmation_id)
        REFERENCES recipient_confirmations (id) ON DELETE CASCADE
);
CREATE INDEX ix_channel_recipients_confirmation ON channel_recipients (confirmation_id);
