-- Opt-out of the recipients of the email channels (notification module, OW-049, T-35): the owner of a mailbox can stop
-- every email an organization sends to it (notices, tests and confirmation requests) from the email itself, with no
-- account, and undo it later with the same token. An OPTED_OUT row is a suppression list: nothing deletes it (the purge
-- skips it) until its organization is deleted, or removing the address and adding it back would reopen the sending.
-- Additive: an instance of an earlier version that lives next to this one during a deployment never writes OPTED_OUT.
ALTER TABLE recipient_confirmations ADD COLUMN opted_out_at timestamptz;

ALTER TABLE recipient_confirmations DROP CONSTRAINT ck_recipient_confirmations_status;
ALTER TABLE recipient_confirmations
    ADD CONSTRAINT ck_recipient_confirmations_status CHECK (status IN ('PENDING', 'CONFIRMED', 'OPTED_OUT'));
ALTER TABLE recipient_confirmations
    ADD CONSTRAINT ck_recipient_confirmations_opted_out CHECK (status <> 'OPTED_OUT' OR opted_out_at IS NOT NULL);
