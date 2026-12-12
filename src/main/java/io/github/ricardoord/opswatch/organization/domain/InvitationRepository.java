package io.github.ricardoord.opswatch.organization.domain;

import io.github.ricardoord.opswatch.organization.Role;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * Invitations, in plain JDBC: every transition is one {@code UPDATE} with its conditions in the {@code WHERE}, so the
 * database decides who wins when two requests race, and each method reads what is stored now, never an entity cached
 * by an earlier read in the same transaction.
 *
 * <p>Lock order of the callers: the organization's row first, then the invitation's
 * (docs/database/database-design.md). The only method that touches a row without the organization's lock is
 * {@link #attachToken}, one {@code UPDATE} that waits for nothing else.
 */
@Repository
public class InvitationRepository {

    private static final String COLUMNS = """
            id, organization_id, email, role, invited_by, created_at, expires_at, accepted_at, accepted_by, revoked_at,
            revoked_by""";
    private static final String OPEN = "accepted_at IS NULL AND revoked_at IS NULL";

    private final JdbcClient jdbc;

    public InvitationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Stores a new invitation, without a token.
     *
     * @throws org.springframework.dao.DuplicateKeyException if the email already has a pending invitation in the
     *     organization (the unique index {@code ux_invitations_pending})
     */
    public void insert(Invitation invitation) {
        jdbc.sql("""
                        INSERT INTO invitations (id, organization_id, email, role, invited_by, created_at, expires_at)
                        VALUES (:id, :organizationId, :email, :role, :invitedBy, :createdAt, :expiresAt)""")
                .param("id", invitation.id())
                .param("organizationId", invitation.organizationId())
                .param("email", invitation.email())
                .param("role", invitation.role().name())
                .param("invitedBy", invitation.invitedBy())
                .param("createdAt", at(invitation.createdAt()))
                .param("expiresAt", at(invitation.expiresAt()))
                .update();
    }

    public Optional<Invitation> findById(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM invitations WHERE id = :id")
                .param("id", id)
                .query(InvitationRepository::map)
                .optional();
    }

    /** Locks the row until the transaction ends. */
    public Optional<Invitation> findByIdForUpdate(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM invitations WHERE id = :id FOR UPDATE")
                .param("id", id)
                .query(InvitationRepository::map)
                .optional();
    }

    /** Without a lock: to learn the organization to lock first. */
    public Optional<Invitation> findByTokenHash(byte[] tokenHash) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM invitations WHERE token_hash = :tokenHash")
                .param("tokenHash", tokenHash)
                .query(InvitationRepository::map)
                .optional();
    }

    /** Locks the row, and finds it only if it still has that token: a resend in between leaves the token dead. */
    public Optional<Invitation> findByIdAndTokenHashForUpdate(UUID id, byte[] tokenHash) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM invitations WHERE id = :id AND token_hash = :tokenHash FOR UPDATE")
                .param("id", id)
                .param("tokenHash", tokenHash)
                .query(InvitationRepository::map)
                .optional();
    }

    /** Whether the email has an invitation that was neither accepted nor revoked, expired or not. */
    public boolean existsOpen(UUID organizationId, String email) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM invitations WHERE organization_id = :organizationId"
                        + " AND email = :email AND " + OPEN + ")")
                .param("organizationId", organizationId)
                .param("email", email)
                .query(Boolean.class)
                .single();
    }

    /**
     * The invitations that count toward the quota of the organization: open and not expired.
     *
     * @param except an invitation not to count, such as the one being accepted
     */
    public long countLive(UUID organizationId, Instant now, @Nullable UUID except) {
        String sql = "SELECT count(*) FROM invitations WHERE organization_id = :organizationId AND " + OPEN
                + " AND expires_at > :now";
        JdbcClient.StatementSpec spec = jdbc.sql(except == null ? sql : sql + " AND id <> :except")
                .param("organizationId", organizationId)
                .param("now", at(now));
        if (except != null) {
            spec = spec.param("except", except);
        }
        return spec.query(Long.class).single();
    }

    /**
     * The open invitations of the organization, expired ones included.
     *
     * @param pageable sorted by {@code createdAt}, {@code expiresAt}, {@code email} or {@code id}
     */
    public Page<Invitation> findOpen(UUID organizationId, Pageable pageable) {
        List<Invitation> content = jdbc.sql("SELECT " + COLUMNS + " FROM invitations WHERE organization_id ="
                        + " :organizationId AND " + OPEN + orderBy(pageable.getSort()) + " LIMIT :limit OFFSET :offset")
                .param("organizationId", organizationId)
                .param("limit", pageable.getPageSize())
                .param("offset", pageable.getOffset())
                .query(InvitationRepository::map)
                .list();
        long total = jdbc.sql("SELECT count(*) FROM invitations WHERE organization_id = :organizationId AND " + OPEN)
                .param("organizationId", organizationId)
                .query(Long.class)
                .single();
        return new PageImpl<>(content, pageable, total);
    }

    /**
     * Gives the open, unexpired invitation the hash of the token that is about to be emailed, replacing any earlier one.
     * One statement in a transaction of its own, and only for an invitation whose organization is not deleted, so a
     * retried publication that finds it accepted, revoked, expired or gone sends nothing.
     *
     * @return what the email needs, or empty if the invitation can no longer be accepted
     */
    @Transactional
    public Optional<Dispatch> attachToken(UUID id, byte[] tokenHash, Instant now) {
        return jdbc.sql("""
                        UPDATE invitations i SET token_hash = :tokenHash
                        FROM organizations o
                        WHERE i.id = :id AND o.id = i.organization_id AND o.deleted_at IS NULL
                          AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > :now
                        RETURNING i.email, i.role, i.invited_by, i.expires_at, o.name AS organization_name""")
                .param("id", id)
                .param("tokenHash", tokenHash)
                .param("now", at(now))
                .query((rs, row) -> new Dispatch(
                        rs.getString("email"),
                        Role.valueOf(rs.getString("role")),
                        rs.getObject("invited_by", UUID.class),
                        instant(rs, "expires_at"),
                        rs.getString("organization_name")))
                .optional();
    }

    /**
     * Gives an open invitation a new expiry and kills its token: until the new email goes out ({@link #attachToken}) no
     * token works.
     *
     * @return whether it was open
     */
    public boolean renew(UUID id, Instant expiresAt) {
        return jdbc.sql("UPDATE invitations SET token_hash = NULL, expires_at = :expiresAt WHERE id = :id AND " + OPEN)
                        .param("id", id)
                        .param("expiresAt", at(expiresAt))
                        .update()
                == 1;
    }

    /** @return whether it was open */
    public boolean revoke(UUID id, Instant now, UUID revokedBy) {
        return jdbc.sql("UPDATE invitations SET revoked_at = :now, revoked_by = :revokedBy WHERE id = :id AND " + OPEN)
                        .param("id", id)
                        .param("now", at(now))
                        .param("revokedBy", revokedBy)
                        .update()
                == 1;
    }

    /**
     * Revokes the open invitations (expired or not) that {@code invitedBy} made to the organization for any of the
     * {@code roles}, with one {@code UPDATE} under the organization's lock.
     *
     * @return the invitations it revoked
     */
    public List<Invitation> revokeOpenBy(
            UUID organizationId, UUID invitedBy, Collection<Role> roles, Instant now, UUID revokedBy) {
        return jdbc.sql("UPDATE invitations SET revoked_at = :now, revoked_by = :revokedBy"
                        + " WHERE organization_id = :organizationId AND invited_by = :invitedBy AND role IN (:roles)"
                        + " AND " + OPEN + " RETURNING " + COLUMNS)
                .param("now", at(now))
                .param("revokedBy", revokedBy)
                .param("organizationId", organizationId)
                .param("invitedBy", invitedBy)
                .param("roles", roles.stream().map(Role::name).toList())
                .query(InvitationRepository::map)
                .list();
    }

    /** @return whether it was open, unexpired and still had that token */
    public boolean accept(UUID id, byte[] tokenHash, Instant now, UUID acceptedBy) {
        return jdbc.sql("UPDATE invitations SET accepted_at = :now, accepted_by = :acceptedBy"
                                + " WHERE id = :id AND token_hash = :tokenHash AND expires_at > :now AND " + OPEN)
                        .param("id", id)
                        .param("tokenHash", tokenHash)
                        .param("now", at(now))
                        .param("acceptedBy", acceptedBy)
                        .update()
                == 1;
    }

    /**
     * Deletes up to {@code batchSize} invitations that expired, were accepted or were revoked before {@code cutoff}, in
     * its own short transaction (docs/database/data-retention.md).
     *
     * <p>The subquery locks the rows it picks and skips the ones another transaction holds, and the outer
     * {@code DELETE} repeats the conditions. Both are needed against a resend: it renews {@code expires_at} of an
     * expired invitation, and a purge that had already picked the row, and then waited for the resend's lock, would
     * delete the renewed invitation anyway, because {@code id = ANY (…)} alone is not re-checked against the new
     * version of the row.
     *
     * @return how many it deleted
     */
    @Transactional
    public int deleteSettledBefore(Instant cutoff, int batchSize) {
        return jdbc.sql("""
                        DELETE FROM invitations
                        WHERE (expires_at < :cutoff OR accepted_at < :cutoff OR revoked_at < :cutoff)
                          AND id = ANY (ARRAY(
                            SELECT id FROM invitations
                            WHERE expires_at < :cutoff OR accepted_at < :cutoff OR revoked_at < :cutoff
                            LIMIT :batchSize
                            FOR UPDATE SKIP LOCKED))""")
                .param("cutoff", at(cutoff))
                .param("batchSize", batchSize)
                .update();
    }

    /** What the email of an invitation says: who invites, to what and until when. */
    public record Dispatch(String email, Role role, UUID invitedBy, Instant expiresAt, String organizationName) {

        /** Never the email: logs and error reports carry the toString of what they hold. */
        @Override
        public String toString() {
            return "Dispatch[role=" + role + ", invitedBy=" + invitedBy + "]";
        }
    }

    /**
     * Only the columns the API sorts by, written here: no client text reaches the SQL. {@code id} always closes the
     * order, so that rows with equal values keep their place from one page to the next.
     */
    private static String orderBy(Sort sort) {
        if (sort.isUnsorted()) {
            return " ORDER BY created_at, id";
        }
        List<String> orders = new ArrayList<>(sort.stream()
                .map(order -> column(order.getProperty()) + (order.isAscending() ? " ASC" : " DESC"))
                .toList());
        if (sort.stream().noneMatch(order -> "id".equals(order.getProperty()))) {
            orders.add("id");
        }
        return " ORDER BY " + String.join(", ", orders);
    }

    private static String column(String property) {
        return switch (property) {
            case "createdAt" -> "created_at";
            case "expiresAt" -> "expires_at";
            case "email" -> "email";
            case "id" -> "id";
            default -> throw new IllegalArgumentException("Invitations are not sorted by " + property);
        };
    }

    private static Invitation map(ResultSet rs, int row) throws SQLException {
        return new Invitation(
                rs.getObject("id", UUID.class),
                rs.getObject("organization_id", UUID.class),
                rs.getString("email"),
                Role.valueOf(rs.getString("role")),
                rs.getObject("invited_by", UUID.class),
                instant(rs, "created_at"),
                instant(rs, "expires_at"),
                nullableInstant(rs, "accepted_at"),
                rs.getObject("accepted_by", UUID.class),
                nullableInstant(rs, "revoked_at"),
                rs.getObject("revoked_by", UUID.class));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, OffsetDateTime.class).toInstant();
    }

    private static @Nullable Instant nullableInstant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
