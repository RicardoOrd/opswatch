package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.identity.UserSummary;
import io.github.ricardoord.opswatch.organization.AccessControl;
import io.github.ricardoord.opswatch.organization.MemberRemoved;
import io.github.ricardoord.opswatch.organization.MemberRoleChanged;
import io.github.ricardoord.opswatch.organization.Permission;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.domain.Membership;
import io.github.ricardoord.opswatch.organization.domain.MembershipPolicy;
import io.github.ricardoord.opswatch.organization.domain.MembershipRepository;
import io.github.ricardoord.opswatch.organization.domain.OrganizationRepository;
import io.github.ricardoord.opswatch.shared.error.BusinessRuleViolationException;
import io.github.ricardoord.opswatch.shared.error.PermissionDeniedException;
import io.github.ricardoord.opswatch.shared.error.ResourceNotFoundException;
import io.github.ricardoord.opswatch.shared.web.ETags;
import java.time.Clock;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Members and their roles, with the rules of docs/security/authorization-model.md#reglas-que-la-matriz-no-expresa.
 *
 * <p>Every change locks the organization's row first ({@code SELECT … FOR UPDATE}) and only then reads the members and
 * decides: the changes to one organization take turns, and each one is authorized with the roles as they are once it
 * holds the lock, not as they were before another change committed.
 */
@Service
public class MembershipService {

    static final String LAST_OWNER = "An organization needs at least one OWNER.";

    private static final Logger log = LoggerFactory.getLogger(MembershipService.class);

    private final OrganizationRepository organizations;
    private final MembershipRepository memberships;
    private final AccessControl access;
    private final UserDirectory users;
    private final InvitationService invitations;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    public MembershipService(
            OrganizationRepository organizations,
            MembershipRepository memberships,
            AccessControl access,
            UserDirectory users,
            InvitationService invitations,
            ApplicationEventPublisher events,
            Clock clock) {
        this.organizations = organizations;
        this.memberships = memberships;
        this.access = access;
        this.users = users;
        this.invitations = invitations;
        this.events = events;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public Page<Member> list(UUID actorId, UUID organizationId, Pageable pageable) {
        access.require(actorId, organizationId, Permission.MEMBER_READ);
        Page<Membership> page = memberships.findByOrganizationId(organizationId, pageable);
        Map<UUID, UserSummary> byId =
                users.findAllById(page.map(Membership::userId).getContent());
        // A membership's user always exists: the foreign key deletes the membership with it
        return page.map(membership -> new Member(membership, byId.get(membership.userId())));
    }

    /**
     * The checks go in this order: membership of the caller (404), the member (404), the last {@code OWNER} (409),
     * raising one's own role (403), the permission for the roles involved (403) and {@code If-Match} (412).
     *
     * <p>The last {@code OWNER} goes before the permission on purpose: when two {@code OWNER}s demote each other at
     * once, the second one to get the lock is no longer {@code OWNER}, and the answer that explains why is the
     * invariant. On oneself, going down needs no permission, as leaving does not; going up is never allowed.
     *
     * @param role null to keep it
     */
    @Transactional
    public Member changeRole(
            UUID actorId, UUID organizationId, UUID userId, @Nullable Role role, @Nullable String ifMatch) {
        lockActive(organizationId);
        access.require(actorId, organizationId, Permission.MEMBER_READ);
        Membership member = member(organizationId, userId);
        Role from = member.role();
        if (role != null) {
            if (MembershipPolicy.removesLastOwner(from, role, owners(organizationId))) {
                throw new BusinessRuleViolationException(LAST_OWNER);
            }
            boolean onOneself = actorId.equals(userId);
            if (MembershipPolicy.isSelfPromotion(onOneself, from, role)) {
                throw new PermissionDeniedException("Nobody can raise their own role.");
            }
            if (!onOneself) {
                access.require(actorId, organizationId, MembershipPolicy.toManage(from, role));
            }
        }
        ETags.requireMatch(ifMatch, member.savedVersion());
        if (role != null) {
            member.changeRole(role, clock);
            // What their new role cannot give no longer stands (T-11)
            invitations.revokeBeyondRole(actorId, organizationId, userId, role);
            // Gives the response its new version
            memberships.flush();
            if (role != from) {
                events.publishEvent(
                        new MemberRoleChanged(organizationId, userId, from, role, clock.instant(), actorId));
                log.atInfo()
                        .addKeyValue("event.category", "security")
                        .addKeyValue("event.action", "membership.role_changed")
                        .addKeyValue("user.id", actorId)
                        .addKeyValue("organization.id", organizationId)
                        .addKeyValue("member.id", userId)
                        .addKeyValue("member.role.from", from)
                        .addKeyValue("member.role.to", role)
                        .log("Member role changed");
            }
        }
        return new Member(member, user(userId));
    }

    /**
     * Removes a member, or lets the caller leave: any member may leave, except the last {@code OWNER}. Removing someone
     * else needs the permission for that member's role.
     */
    @Transactional
    public void remove(UUID actorId, UUID organizationId, UUID userId) {
        lockActive(organizationId);
        access.require(actorId, organizationId, Permission.MEMBER_READ);
        Membership member = member(organizationId, userId);
        if (MembershipPolicy.removesLastOwner(member.role(), null, owners(organizationId))) {
            throw new BusinessRuleViolationException(LAST_OWNER);
        }
        if (!actorId.equals(userId)) {
            access.require(actorId, organizationId, MembershipPolicy.toManage(member.role()));
        }
        memberships.delete(member);
        // An invitation they made must not outlive their permission to make it (T-11)
        invitations.revokeBeyondRole(actorId, organizationId, userId, null);
        events.publishEvent(new MemberRemoved(organizationId, userId, member.role(), clock.instant(), actorId));
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "membership.removed")
                .addKeyValue("event.reason", actorId.equals(userId) ? "left" : "removed")
                .addKeyValue("user.id", actorId)
                .addKeyValue("organization.id", organizationId)
                .addKeyValue("member.id", userId)
                .addKeyValue("member.role", member.role())
                .log("Member removed");
    }

    private void lockActive(UUID organizationId) {
        organizations
                .findActiveByIdForUpdate(organizationId)
                .orElseThrow(() -> new ResourceNotFoundException("organization", organizationId));
    }

    private Membership member(UUID organizationId, UUID userId) {
        return memberships
                .findById(new Membership.Key(organizationId, userId))
                .orElseThrow(() -> new ResourceNotFoundException("member", userId));
    }

    private long owners(UUID organizationId) {
        return memberships.countByOrganizationIdAndRole(organizationId, Role.OWNER);
    }

    private UserSummary user(UUID userId) {
        return users.findById(userId).orElseThrow(() -> new ResourceNotFoundException("user", userId));
    }
}
