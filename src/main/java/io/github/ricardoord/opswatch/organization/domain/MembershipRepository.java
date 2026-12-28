package io.github.ricardoord.opswatch.organization.domain;

import io.github.ricardoord.opswatch.organization.Role;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface MembershipRepository extends JpaRepository<Membership, Membership.Key> {

    /** Empty if the user is not a member, or if the organization does not exist or is deleted. */
    @Query("""
            SELECT m.role FROM Membership m JOIN Organization o ON o.id = m.organizationId
            WHERE m.organizationId = :organizationId AND m.userId = :userId AND o.deletedAt IS NULL""")
    Optional<Role> findActiveRole(UUID organizationId, UUID userId);

    /** The users of an active organization; none if it does not exist or is deleted. */
    @Query("""
            SELECT m.userId FROM Membership m JOIN Organization o ON o.id = m.organizationId
            WHERE m.organizationId = :organizationId AND o.deletedAt IS NULL""")
    List<UUID> findUserIdsOfActive(UUID organizationId);

    Page<Membership> findByOrganizationId(UUID organizationId, Pageable pageable);

    long countByOrganizationId(UUID organizationId);

    long countByOrganizationIdAndRole(UUID organizationId, Role role);

    /**
     * The organizations not deleted that have an {@code OWNER} and none of them is active: every owner is among
     * {@code disabledUserIds}. An organization with an owner outside the array is not listed, and neither is one with
     * no {@code OWNER} at all (it cannot happen: the last one cannot leave).
     *
     * <p>Native, with the ids as one {@code uuid[]} parameter: an {@code IN} list takes a bind parameter per id, and the
     * driver stops at 65 535 of them.
     *
     * @param disabledUserIds the disabled accounts; not empty
     */
    @Query(nativeQuery = true, value = """
            SELECT o.id FROM organizations o
            WHERE o.deleted_at IS NULL
                AND EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.organization_id = o.id AND m.role = 'OWNER' AND m.user_id = ANY (:disabledUserIds))
                AND NOT EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.organization_id = o.id AND m.role = 'OWNER' AND NOT (m.user_id = ANY (:disabledUserIds)))""")
    List<UUID> findOrganizationsWithoutActiveOwner(UUID[] disabledUserIds);
}
