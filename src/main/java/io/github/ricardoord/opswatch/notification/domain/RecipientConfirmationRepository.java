package io.github.ricardoord.opswatch.notification.domain;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * The confirmations of the recipients and the references of the channels to them, in plain JDBC: every transition is one
 * {@code UPDATE} with its conditions in the {@code WHERE}, so the database decides who wins when two requests race, and
 * each method reads what is stored now, never an entity cached by an earlier read in the same transaction.
 *
 * <p>Lock order of the callers (docs/database/database-design.md): the advisory lock of the organization's channels, then
 * the rows of {@code recipient_confirmations}, then the channel's row (written at the flush of the change). Confirming and
 * {@link #attachToken} each touch one row with one {@code UPDATE} and wait for nothing else, so they cannot close a cycle
 * with the callers. Opting out and undoing it ({@link #optOut}, {@link #optIn}) are the same: one {@code UPDATE} of one
 * row that waits for nothing else. The purge skips the rows somebody holds, and never deletes an opted-out one.
 */
@Repository
public class RecipientConfirmationRepository {

    private static final String ORPHAN_AND_OLD = """
            NOT EXISTS (SELECT 1 FROM channel_recipients cr WHERE cr.confirmation_id = rc.id)
              AND rc.status <> 'OPTED_OUT'
              AND COALESCE(rc.requested_at, rc.created_at) < :cutoff""";

    private final JdbcClient jdbc;

    public RecipientConfirmationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * The confirmation of the address, created if there is none, and locked until the transaction ends. One statement:
     * a purge that deletes the row at the same moment makes PostgreSQL insert it again instead of failing on the
     * reference that comes next. {@code id} and {@code addressCiphertext} are only used if the row is new, and the
     * ciphertext must be sealed for that {@code id}.
     *
     * @return the row that exists, which has the id of the one that was already there, if any
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public RecipientConfirmation findOrCreate(
            UUID id, UUID organizationId, byte[] addressFingerprint, byte[] addressCiphertext, Instant now) {
        return jdbc.sql("""
                        INSERT INTO recipient_confirmations
                            (id, organization_id, address_fingerprint, address_ciphertext, created_at)
                        VALUES (:id, :organizationId, :fingerprint, :ciphertext, :now)
                        ON CONFLICT (organization_id, address_fingerprint)
                        DO UPDATE SET organization_id = EXCLUDED.organization_id
                        RETURNING id, organization_id, status, requested_at""")
                .param("id", id)
                .param("organizationId", organizationId)
                .param("fingerprint", addressFingerprint)
                .param("ciphertext", addressCiphertext)
                .param("now", at(now))
                .query(RecipientConfirmationRepository::map)
                .single();
    }

    /**
     * Makes the channel reference exactly these confirmations: the ones it no longer lists go, the new ones come in.
     * Under the channel's change, in its transaction.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void replaceReferences(UUID channelId, Collection<UUID> confirmationIds) {
        if (confirmationIds.isEmpty()) {
            jdbc.sql("DELETE FROM channel_recipients WHERE channel_id = :channelId")
                    .param("channelId", channelId)
                    .update();
            return;
        }
        jdbc.sql("DELETE FROM channel_recipients WHERE channel_id = :channelId AND confirmation_id NOT IN (:ids)")
                .param("channelId", channelId)
                .param("ids", confirmationIds)
                .update();
        for (UUID confirmationId : confirmationIds) {
            jdbc.sql("""
                            INSERT INTO channel_recipients (channel_id, confirmation_id)
                            VALUES (:channelId, :confirmationId)
                            ON CONFLICT DO NOTHING""")
                    .param("channelId", channelId)
                    .param("confirmationId", confirmationId)
                    .update();
        }
    }

    /**
     * Asks for the confirmation: it must be pending and not asked for since {@code notAskedSince}. The token that went
     * out before stops working now, before the new one exists ({@link #attachToken}).
     *
     * @return whether it was asked for: false if it is already confirmed or was asked for too recently
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean request(UUID id, Instant now, Instant notAskedSince, UUID requestedBy) {
        return jdbc.sql("""
                                UPDATE recipient_confirmations
                                SET requested_at = :now, requested_by = :requestedBy, token_hash = NULL
                                WHERE id = :id AND status = 'PENDING'
                                  AND (requested_at IS NULL OR requested_at <= :notAskedSince)""")
                        .param("id", id)
                        .param("now", at(now))
                        .param("requestedBy", requestedBy)
                        .param("notAskedSince", at(notAskedSince))
                        .update()
                == 1;
    }

    /** The requests of an organization since the instant. Counted with its advisory lock held. */
    public Requests requestsOfOrganizationSince(UUID organizationId, Instant since) {
        return jdbc.sql("""
                        SELECT count(*) AS total, min(requested_at) AS oldest FROM recipient_confirmations
                        WHERE organization_id = :organizationId AND requested_at > :since""")
                .param("organizationId", organizationId)
                .param("since", at(since))
                .query(RecipientConfirmationRepository::requests)
                .single();
    }

    /** The requests of a user, in any organization, since the instant. */
    public Requests requestsOfUserSince(UUID userId, Instant since) {
        return jdbc.sql("""
                        SELECT count(*) AS total, min(requested_at) AS oldest FROM recipient_confirmations
                        WHERE requested_by = :userId AND requested_at > :since""")
                .param("userId", userId)
                .param("since", at(since))
                .query(RecipientConfirmationRepository::requests)
                .single();
    }

    /**
     * Gives the pending confirmation that was asked for at {@code requestedAt} the hash of the token that is about to be
     * emailed, replacing any earlier one. One statement in a transaction of its own, and only if a channel still
     * references the confirmation, so that a retried publication of a request that was replaced, confirmed or whose
     * channel is gone sends nothing.
     *
     * @return what the email needs, or empty if there is nothing to send
     */
    @Transactional
    public Optional<Attached> attachToken(
            UUID id, UUID channelId, Instant requestedAt, byte[] tokenHash, Instant expiresAt) {
        return jdbc.sql("""
                        UPDATE recipient_confirmations rc SET token_hash = :tokenHash, expires_at = :expiresAt
                        FROM channel_recipients cr, notification_channels c
                        WHERE rc.id = :id AND cr.confirmation_id = rc.id AND cr.channel_id = :channelId
                          AND c.id = cr.channel_id
                          AND rc.status = 'PENDING' AND rc.requested_at = :requestedAt
                        RETURNING rc.organization_id, rc.address_ciphertext, c.name AS channel_name""")
                .param("id", id)
                .param("channelId", channelId)
                .param("requestedAt", at(requestedAt))
                .param("tokenHash", tokenHash)
                .param("expiresAt", at(expiresAt))
                .query((rs, row) -> new Attached(
                        rs.getObject("organization_id", UUID.class),
                        rs.getBytes("address_ciphertext"),
                        rs.getString("channel_name")))
                .optional();
    }

    /**
     * Confirms the pending address whose token this is, and drops the token: it works once.
     *
     * @return the confirmation, or empty if the hash is unknown, was used or replaced, or expired
     */
    @Transactional
    public Optional<RecipientConfirmation> confirm(byte[] tokenHash, Instant now) {
        return jdbc.sql("""
                        UPDATE recipient_confirmations
                        SET status = 'CONFIRMED', confirmed_at = :now, token_hash = NULL
                        WHERE token_hash = :tokenHash AND status = 'PENDING' AND expires_at > :now
                        RETURNING id, organization_id, status, requested_at""")
                .param("now", at(now))
                .param("tokenHash", tokenHash)
                .query(RecipientConfirmationRepository::map)
                .optional();
    }

    /** Whether a pending confirmation has this token but it expired: only to tell the security log why it failed. */
    public boolean hasExpiredToken(byte[] tokenHash, Instant now) {
        return jdbc.sql("""
                        SELECT EXISTS (SELECT 1 FROM recipient_confirmations
                                       WHERE token_hash = :tokenHash AND expires_at <= :now)""")
                .param("tokenHash", tokenHash)
                .param("now", at(now))
                .query(Boolean.class)
                .single();
    }

    /**
     * Opts the address out: it must be pending or confirmed. The confirmation in progress stops working too: the token
     * hash and its expiry go. One statement, so the database decides who wins against a confirmation that races it.
     *
     * @return the confirmation, or empty if there is none with this id or it was opted out already: {@link #find} tells
     *     which
     */
    @Transactional
    public Optional<RecipientConfirmation> optOut(UUID id, Instant now) {
        return jdbc.sql("""
                        UPDATE recipient_confirmations
                        SET status = 'OPTED_OUT', opted_out_at = :now, token_hash = NULL, expires_at = NULL
                        WHERE id = :id AND status IN ('PENDING', 'CONFIRMED')
                        RETURNING id, organization_id, status, requested_at""")
                .param("id", id)
                .param("now", at(now))
                .query(RecipientConfirmationRepository::map)
                .optional();
    }

    /**
     * Undoes the opt-out: only an opted-out address changes, and becomes confirmed, because only the owner of the mailbox
     * holds the token that gets here. Any other address stays as it is.
     *
     * @return the confirmation, or empty if there is none with this id or it was not opted out: {@link #find} tells which
     */
    @Transactional
    public Optional<RecipientConfirmation> optIn(UUID id, Instant now) {
        return jdbc.sql("""
                        UPDATE recipient_confirmations
                        SET status = 'CONFIRMED', confirmed_at = :now
                        WHERE id = :id AND status = 'OPTED_OUT'
                        RETURNING id, organization_id, status, requested_at""")
                .param("id", id)
                .param("now", at(now))
                .query(RecipientConfirmationRepository::map)
                .optional();
    }

    /**
     * What is stored now for this id: after an {@code UPDATE} that changed nothing, to tell a missing row from one that
     * was already there.
     */
    public Optional<RecipientConfirmation> find(UUID id) {
        return jdbc.sql("""
                        SELECT id, organization_id, status, requested_at FROM recipient_confirmations
                        WHERE id = :id""")
                .param("id", id)
                .query(RecipientConfirmationRepository::map)
                .optional();
    }

    /**
     * The confirmations of the organization among {@code fingerprints}, by fingerprint in hex: which of them have a row,
     * and in what state. An address without a row is not in the result.
     */
    public Map<String, Known> deliverableAmong(UUID organizationId, Collection<byte[]> fingerprints) {
        if (fingerprints.isEmpty()) {
            return Map.of();
        }
        return jdbc
                .sql("""
                        SELECT address_fingerprint, id, status FROM recipient_confirmations
                        WHERE organization_id = :organizationId AND address_fingerprint IN (:fingerprints)""")
                .param("organizationId", organizationId)
                .param("fingerprints", List.copyOf(fingerprints))
                .query((rs, row) -> Map.entry(
                        HexFormat.of().formatHex(rs.getBytes("address_fingerprint")),
                        new Known(rs.getObject("id", UUID.class), ConfirmationStatus.valueOf(rs.getString("status")))))
                .list()
                .stream()
                .collect(Collectors.toUnmodifiableMap(Map.Entry::getKey, Map.Entry::getValue));
    }

    /**
     * Deletes up to {@code batchSize} confirmations that no channel references and were last asked for (or, if never,
     * created) before {@code cutoff}, in its own short transaction (docs/database/data-retention.md). Younger ones stay:
     * deleting an address the moment it is removed would let removing it and adding it again skip the limit of one request
     * per address every 24 hours.
     *
     * <p>Two statements, each with the conditions. The first locks the rows it picks and skips the ones another
     * transaction holds: a change of a channel that is adding the address back holds its row from the moment it finds it.
     * The second deletes with a snapshot taken after those locks, so a change that committed meanwhile, with its
     * reference, is seen and the row stays. A change that waits for the row finds it deleted and inserts it again
     * ({@link #findOrCreate}).
     *
     * @return how many it deleted
     */
    @Transactional
    public int deleteOrphansBefore(Instant cutoff, int batchSize) {
        List<UUID> ids = jdbc.sql("SELECT rc.id FROM recipient_confirmations rc WHERE " + ORPHAN_AND_OLD
                        + " LIMIT :batchSize FOR UPDATE SKIP LOCKED")
                .param("cutoff", at(cutoff))
                .param("batchSize", batchSize)
                .query(UUID.class)
                .list();
        if (ids.isEmpty()) {
            return 0;
        }
        return jdbc.sql("DELETE FROM recipient_confirmations rc WHERE rc.id IN (:ids) AND " + ORPHAN_AND_OLD)
                .param("ids", ids)
                .param("cutoff", at(cutoff))
                .update();
    }

    /** Every confirmation of a deleted organization, with the references to them. */
    @Transactional
    public int deleteByOrganizationId(UUID organizationId) {
        return jdbc.sql("DELETE FROM recipient_confirmations WHERE organization_id = :organizationId")
                .param("organizationId", organizationId)
                .update();
    }

    /**
     * What the requests of a scope in a period amount to.
     *
     * @param oldest the oldest of them; null if there are none
     */
    public record Requests(long count, @Nullable Instant oldest) {}

    /** The confirmation of an address and where it stands. */
    public record Known(UUID id, ConfirmationStatus status) {}

    /** What the email of a confirmation says; the address is still sealed. */
    public record Attached(UUID organizationId, byte[] addressCiphertext, String channelName) {

        /** Never the ciphertext: logs and error reports carry the toString of what they hold. */
        @Override
        public String toString() {
            return "Attached[organizationId=" + organizationId + "]";
        }
    }

    private static RecipientConfirmation map(ResultSet rs, int row) throws SQLException {
        return new RecipientConfirmation(
                rs.getObject("id", UUID.class),
                rs.getObject("organization_id", UUID.class),
                ConfirmationStatus.valueOf(rs.getString("status")),
                nullableInstant(rs, "requested_at"));
    }

    private static Requests requests(ResultSet rs, int row) throws SQLException {
        return new Requests(rs.getLong("total"), nullableInstant(rs, "oldest"));
    }

    private static @Nullable Instant nullableInstant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
