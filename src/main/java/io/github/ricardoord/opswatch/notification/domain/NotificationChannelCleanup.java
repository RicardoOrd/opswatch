package io.github.ricardoord.opswatch.notification.domain;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The bulk deletion of the channels of a deleted project or organization, with plain JDBC so that the same statement
 * that deletes them hands back what it deleted ({@code DELETE … RETURNING}): the audit log needs the name and the type
 * of each one, which are gone afterwards. A bulk delete is safe here, unlike a bulk update: a {@code PATCH} that read
 * one of them before fails on its version instead of writing it back. Their deliveries go with them
 * ({@code ON DELETE CASCADE}).
 */
@Repository
public class NotificationChannelCleanup {

    private final JdbcClient jdbc;

    NotificationChannelCleanup(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** A channel that was deleted: the name and the type are the ones it had. */
    public record DeletedChannel(UUID id, UUID organizationId, String name, ChannelType type) {}

    /** The channels limited to the project; those of every project stay. */
    public List<DeletedChannel> deleteByProjectId(UUID projectId) {
        return jdbc.sql("DELETE FROM notification_channels WHERE project_id = :projectId"
                        + " RETURNING id, organization_id, name, type")
                .param("projectId", projectId)
                .query(NotificationChannelCleanup::map)
                .list();
    }

    /** Every channel of the organization. */
    public List<DeletedChannel> deleteByOrganizationId(UUID organizationId) {
        return jdbc.sql("DELETE FROM notification_channels WHERE organization_id = :organizationId"
                        + " RETURNING id, organization_id, name, type")
                .param("organizationId", organizationId)
                .query(NotificationChannelCleanup::map)
                .list();
    }

    private static DeletedChannel map(ResultSet row, int number) throws SQLException {
        return new DeletedChannel(
                row.getObject("id", UUID.class),
                row.getObject("organization_id", UUID.class),
                row.getString("name"),
                ChannelType.valueOf(row.getString("type")));
    }
}
