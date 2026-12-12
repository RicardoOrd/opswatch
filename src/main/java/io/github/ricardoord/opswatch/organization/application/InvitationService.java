package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.identity.UserSummary;
import io.github.ricardoord.opswatch.organization.AccessControl;
import io.github.ricardoord.opswatch.organization.InvitationCreated;
import io.github.ricardoord.opswatch.organization.InvitationEmailRequested;
import io.github.ricardoord.opswatch.organization.InvitationRevoked;
import io.github.ricardoord.opswatch.organization.MemberJoined;
import io.github.ricardoord.opswatch.organization.Permission;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.domain.Invitation;
import io.github.ricardoord.opswatch.organization.domain.InvitationRepository;
import io.github.ricardoord.opswatch.organization.domain.Membership;
import io.github.ricardoord.opswatch.organization.domain.MembershipPolicy;
import io.github.ricardoord.opswatch.organization.domain.MembershipRepository;
import io.github.ricardoord.opswatch.organization.domain.Organization;
import io.github.ricardoord.opswatch.organization.domain.OrganizationRepository;
import io.github.ricardoord.opswatch.shared.error.ConflictException;
import io.github.ricardoord.opswatch.shared.error.QuotaExceededException;
import io.github.ricardoord.opswatch.shared.error.RateLimitExceededException;
import io.github.ricardoord.opswatch.shared.error.ResourceNotFoundException;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import io.github.ricardoord.opswatch.shared.ratelimit.KeyedRateLimiter;
import io.github.ricardoord.opswatch.shared.security.EmailHash;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.spi.LoggingEventBuilder;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionOperations;

/**
 * Invitations: the only way to add a member (T-06). Whoever invites learns nothing about the email they invite, and the
 * person invited joins by accepting with their own verified account.
 *
 * <p>Every change locks the organization's row first and the invitation's second, the same order everywhere, and then
 * decides with what it finds under the lock: the changes to one organization take turns. {@code InvitationEmailListener}
 * touches the invitation row alone, with one {@code UPDATE}, so it cannot close a cycle with them.
 *
 * <p>Authorization comes in two steps. Before any lock (and before spending a rate limit) the caller must be a member
 * and hold the permission for the invitation's role; under the lock it is checked again, with the roles as they are
 * then. Whoever is not a member of the organization gets {@code 404} about the invitation, never about the
 * organization, so an invitation id reveals nothing.
 */
@Service
@EnableConfigurationProperties(InvitationProperties.class)
public class InvitationService {

    private static final Logger log = LoggerFactory.getLogger(InvitationService.class);

    private final OrganizationRepository organizations;
    private final MembershipRepository memberships;
    private final InvitationRepository invitations;
    private final AccessControl access;
    private final UserDirectory users;
    private final OrganizationLimits limits;
    private final InvitationProperties properties;
    private final ApplicationEventPublisher events;
    private final IdGenerator ids;
    private final TransactionOperations transactions;
    private final Clock clock;
    private final KeyedRateLimiter perOrganization;
    private final KeyedRateLimiter perUser;

    public InvitationService(
            OrganizationRepository organizations,
            MembershipRepository memberships,
            InvitationRepository invitations,
            AccessControl access,
            UserDirectory users,
            OrganizationLimits limits,
            InvitationProperties properties,
            ApplicationEventPublisher events,
            IdGenerator ids,
            TransactionOperations transactions,
            Clock clock) {
        this.organizations = organizations;
        this.memberships = memberships;
        this.invitations = invitations;
        this.access = access;
        this.users = users;
        this.limits = limits;
        this.properties = properties;
        this.events = events;
        this.ids = ids;
        this.transactions = transactions;
        this.clock = clock;
        this.perOrganization = new KeyedRateLimiter(properties.rateLimitPerOrganization(), clock);
        this.perUser = new KeyedRateLimiter(properties.rateLimitPerUser(), clock);
    }

    /**
     * Invites an email, whether or not it has an account: the answer is the same. The email goes out after the commit.
     * Authorized before the rate limits are spent, so that someone who may not invite never uses up those of the
     * organization.
     *
     * @throws ResourceNotFoundException if the caller is not a member of the organization, or it does not exist or is
     *     deleted (404)
     * @throws io.github.ricardoord.opswatch.shared.error.PermissionDeniedException if the caller may not give that
     *     role (403)
     * @throws RateLimitExceededException if the caller or the organization sent as many as allowed in the period (429)
     * @throws ConflictException if the email belongs to a member, or already has a pending invitation (409)
     * @throws QuotaExceededException if the members and the pending invitations fill the organization (422)
     */
    public InvitationView create(UUID actorId, UUID organizationId, String email, Role role) {
        access.require(actorId, organizationId, MembershipPolicy.toManage(role));
        consumeLimits(actorId, organizationId);
        Invitation invitation = Objects.requireNonNull(
                transactions.execute(status -> createLocked(actorId, organizationId, email, role)));
        security("org.invitation.created", actorId, invitation).log("Invitation created");
        return view(invitation);
    }

    /** The pending invitations of the organization, the expired ones too, each with its status. */
    @Transactional(readOnly = true)
    public Page<InvitationView> list(UUID actorId, UUID organizationId, Pageable pageable) {
        access.require(actorId, organizationId, Permission.MEMBER_MANAGE_BASIC);
        Instant now = now();
        return invitations.findOpen(organizationId, pageable).map(invitation -> view(invitation, now));
    }

    /**
     * @throws ResourceNotFoundException if it does not exist, was accepted or revoked, or the caller is not a member of
     *     its organization (404, the same for all)
     * @throws io.github.ricardoord.opswatch.shared.error.PermissionDeniedException if the caller may not manage the
     *     invitation's role (403)
     */
    @Transactional(readOnly = true)
    public InvitationView get(UUID actorId, UUID invitationId) {
        return view(authorized(actorId, invitationId));
    }

    /**
     * Gives the invitation a new expiry and kills its token; the listener sends the email with a new one when the
     * transaction commits. The token of the earlier email stops working now, before the new one exists.
     *
     * @throws RateLimitExceededException as {@link #create}
     * @throws QuotaExceededException if the invitation had expired and the members and the pending invitations have
     *     filled the organization since (422)
     */
    public void resend(UUID actorId, UUID invitationId) {
        Invitation seen = authorized(actorId, invitationId);
        consumeLimits(actorId, seen.organizationId());
        Invitation resent = Objects.requireNonNull(transactions.execute(status -> {
            Invitation locked = lockedOpen(actorId, invitationId);
            Instant now = now();
            if (!locked.expiresAt().isAfter(now)) {
                // An expired invitation does not count toward the quota, so renewing it takes a place again
                requireRoom(locked.organizationId(), locked.id());
            }
            Instant expiresAt = now.plus(properties.ttl());
            if (!invitations.renew(locked.id(), expiresAt)) {
                throw notFound(invitationId);
            }
            events.publishEvent(new InvitationEmailRequested(locked.id()));
            return locked;
        }));
        security("org.invitation.resent", actorId, resent).log("Invitation resent");
    }

    /**
     * Revokes the invitation, expired or not: its token stops working at once.
     *
     * @throws ResourceNotFoundException as {@link #get}
     */
    @Transactional
    public void revoke(UUID actorId, UUID invitationId) {
        authorized(actorId, invitationId);
        Invitation locked = lockedOpen(actorId, invitationId);
        if (!invitations.revoke(locked.id(), now(), actorId)) {
            throw notFound(invitationId);
        }
        events.publishEvent(new InvitationRevoked(
                locked.id(), locked.organizationId(), InvitationRevoked.Reason.MANUAL, clock.instant(), actorId));
        security("org.invitation.revoked", actorId, locked).log("Invitation revoked");
    }

    /**
     * Revokes the open invitations, expired or not, that {@code inviterId} made to the organization for a role their
     * {@code role} cannot give: the ones that need a permission it lacks. Without it, someone removed from the
     * organization, or demoted, would leave behind an invitation that still works (a removed {@code OWNER}'s
     * accomplice would join as {@code OWNER} within the 7 days). Runs in the transaction that removes or demotes them,
     * with the organization already locked.
     *
     * @param actorId who removes or demotes them, or the member themselves if they leave
     * @param role their role after the change; null if they leave or are removed, which revokes every one
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void revokeBeyondRole(UUID actorId, UUID organizationId, UUID inviterId, @Nullable Role role) {
        List<Role> beyond = Arrays.stream(Role.values())
                .filter(given -> role == null || !role.grants(MembershipPolicy.toManage(given)))
                .toList();
        if (beyond.isEmpty()) {
            return;
        }
        for (Invitation revoked : invitations.revokeOpenBy(organizationId, inviterId, beyond, now(), actorId)) {
            events.publishEvent(new InvitationRevoked(
                    revoked.id(),
                    revoked.organizationId(),
                    InvitationRevoked.Reason.INVITER_LOST_PERMISSION,
                    clock.instant(),
                    actorId));
            security("org.invitation.revoked", actorId, revoked)
                    .addKeyValue("event.reason", "inviter-lost-permission")
                    .log("Invitation revoked: the member who made it no longer holds the permission");
        }
    }

    /**
     * Joins the organization with the invitation's role. The token, the organization and the invitation are locked in
     * that order and checked again under the lock, so of two simultaneous calls, or of an acceptance and a revocation,
     * only one wins. Everything that makes the token unusable, including an account whose verified email is not the
     * one invited, answers alike and changes nothing: the invitation stays available for whoever it was meant for.
     *
     * @throws InvalidInvitationTokenException for every token that cannot be used by this caller (400)
     * @throws ConflictException if the caller is already a member (409)
     * @throws QuotaExceededException if the organization filled up since the invitation was sent (422)
     */
    public AcceptedInvitation accept(UUID actorId, String token) {
        if (!OpaqueTokens.hasShape(token, InvitationEmails.TOKEN_PREFIX)) {
            throw failed(actorId, new InvalidInvitationTokenException("malformed"));
        }
        Accepted accepted;
        try {
            accepted = Objects.requireNonNull(transactions.execute(status -> acceptLocked(actorId, token)));
        } catch (InvalidInvitationTokenException ex) {
            throw failed(actorId, ex);
        }
        security("org.invitation.accepted", actorId, accepted.invitation()).log("Invitation accepted");
        return accepted.membership();
    }

    private Invitation createLocked(UUID actorId, UUID organizationId, String email, Role role) {
        lockActive(organizationId);
        // With the roles as they are now: the caller may have been demoted while waiting for the lock
        access.require(actorId, organizationId, MembershipPolicy.toManage(role));
        Invitation invitation =
                Invitation.create(ids.next(), organizationId, email, role, actorId, properties.ttl(), clock);
        // Whoever invites already sees the members, so this answer tells them nothing new. It is the only one that
        // depends on an account existing
        boolean alreadyMember = users.findByEmail(invitation.email())
                .map(UserSummary::id)
                .filter(userId -> memberships.existsById(new Membership.Key(organizationId, userId)))
                .isPresent();
        if (alreadyMember) {
            throw new ConflictException("The user is already a member of the organization.");
        }
        if (invitations.existsOpen(organizationId, invitation.email())) {
            throw pendingConflict();
        }
        requireRoom(organizationId, null);
        try {
            invitations.insert(invitation);
        } catch (DuplicateKeyException ex) {
            // The unique index, if anything slipped past the check
            throw pendingConflict();
        }
        events.publishEvent(new InvitationEmailRequested(invitation.id()));
        events.publishEvent(
                new InvitationCreated(invitation.id(), organizationId, invitation.role(), clock.instant(), actorId));
        return invitation;
    }

    private Accepted acceptLocked(UUID actorId, String token) {
        byte[] tokenHash = OpaqueTokens.sha256(token);
        Invitation seen = invitations
                .findByTokenHash(tokenHash)
                .orElseThrow(() -> new InvalidInvitationTokenException("unknown"));
        // The organization before the invitation, as everywhere. Deleted: the invitation stays but cannot be used
        Organization organization = organizations
                .findActiveByIdForUpdate(seen.organizationId())
                .orElseThrow(() -> new InvalidInvitationTokenException("organization-gone"));
        Invitation invitation = invitations
                .findByIdAndTokenHashForUpdate(seen.id(), tokenHash)
                .orElseThrow(() -> new InvalidInvitationTokenException("replaced"));
        Instant now = now();
        if (!invitation.isOpen() || !invitation.expiresAt().isAfter(now)) {
            throw new InvalidInvitationTokenException("not-pending");
        }
        boolean theirs = users.verifiedEmailOf(actorId)
                .map(email -> email.equals(invitation.email()))
                .orElse(false);
        if (!theirs) {
            throw new InvalidInvitationTokenException("email-mismatch");
        }
        if (memberships.existsById(new Membership.Key(organization.id(), actorId))) {
            throw new ConflictException("You are already a member of the organization.");
        }
        requireRoom(organization.id(), invitation.id());
        Membership membership =
                memberships.saveAndFlush(Membership.of(organization.id(), actorId, invitation.role(), clock));
        if (!invitations.accept(invitation.id(), tokenHash, now, actorId)) {
            // Cannot happen under the lock; if it did, the rollback undoes the membership
            throw new InvalidInvitationTokenException("not-pending");
        }
        events.publishEvent(
                new MemberJoined(organization.id(), actorId, membership.role(), invitation.id(), clock.instant()));
        return new Accepted(
                invitation,
                new AcceptedInvitation(
                        organization.id(), organization.name(), membership.role(), membership.createdAt()));
    }

    private record Accepted(Invitation invitation, AcceptedInvitation membership) {}

    /**
     * Members plus the invitations still alive must leave room for one more.
     *
     * @param except the invitation being accepted, which is the member that is about to exist
     */
    private void requireRoom(UUID organizationId, @Nullable UUID except) {
        int limit = limits.membersPerOrganization();
        long taken = memberships.countByOrganizationId(organizationId)
                + invitations.countLive(organizationId, now(), except);
        if (taken >= limit) {
            throw new QuotaExceededException(
                    "The organization already has " + limit + " members and pending invitations, the most allowed.");
        }
    }

    /**
     * The invitation as the caller may see it, without a lock: it exists and is open, the caller is a member of its
     * organization and may manage its role.
     */
    private Invitation authorized(UUID actorId, UUID invitationId) {
        Invitation invitation =
                invitations.findById(invitationId).filter(Invitation::isOpen).orElseThrow(() -> notFound(invitationId));
        requireToManage(actorId, invitation);
        return invitation;
    }

    /** The organization's lock, then the invitation's, and the authorization again with what they say now. */
    private Invitation lockedOpen(UUID actorId, UUID invitationId) {
        Invitation seen = invitations.findById(invitationId).orElseThrow(() -> notFound(invitationId));
        organizations.findActiveByIdForUpdate(seen.organizationId()).orElseThrow(() -> notFound(invitationId));
        Invitation locked = invitations
                .findByIdForUpdate(invitationId)
                .filter(Invitation::isOpen)
                .orElseThrow(() -> notFound(invitationId));
        requireToManage(actorId, locked);
        return locked;
    }

    private void requireToManage(UUID actorId, Invitation invitation) {
        try {
            access.require(actorId, invitation.organizationId(), Permission.MEMBER_READ);
        } catch (ResourceNotFoundException ex) {
            // About the invitation, not the organization: the id of the organization stays hidden
            throw notFound(invitation.id());
        }
        access.require(actorId, invitation.organizationId(), MembershipPolicy.toManage(invitation.role()));
    }

    private void lockActive(UUID organizationId) {
        organizations
                .findActiveByIdForUpdate(organizationId)
                .orElseThrow(() -> new ResourceNotFoundException("organization", organizationId));
    }

    /** The user first, then the organization: an attempt the user's limit rejects does not spend the organization's. */
    private void consumeLimits(UUID actorId, UUID organizationId) {
        perUser.consume(actorId.toString(), () -> logLimitReached("invitations-per-user", actorId, organizationId));
        perOrganization.consume(
                organizationId.toString(),
                () -> logLimitReached("invitations-per-organization", actorId, organizationId));
    }

    /** A security event (docs/devops/observability.md#eventos-de-seguridad). */
    private static void logLimitReached(String limit, UUID actorId, UUID organizationId) {
        log.atWarn()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "org.invitation.rate_limited")
                .addKeyValue("event.reason", limit)
                .addKeyValue("user.id", actorId)
                .addKeyValue("organization.id", organizationId)
                .log("Rate limit {} reached", limit);
    }

    /** A security event about an invitation: the email only as a hash, and never the token. */
    private static LoggingEventBuilder security(String action, UUID actorId, Invitation invitation) {
        return log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", action)
                .addKeyValue("user.id", actorId)
                .addKeyValue("organization.id", invitation.organizationId())
                .addKeyValue("invitation.id", invitation.id())
                .addKeyValue("invitation.role", invitation.role())
                .addKeyValue("user.email.hash", EmailHash.of(invitation.email()));
    }

    private static InvalidInvitationTokenException failed(UUID actorId, InvalidInvitationTokenException ex) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "org.invitation.accept_failed")
                .addKeyValue("event.reason", ex.reason())
                .addKeyValue("user.id", actorId)
                .log("Invitation token rejected");
        return ex;
    }

    private static ConflictException pendingConflict() {
        return new ConflictException("The email already has a pending invitation. Resend it or revoke it.");
    }

    private static ResourceNotFoundException notFound(UUID invitationId) {
        return new ResourceNotFoundException("invitation", invitationId);
    }

    private InvitationView view(Invitation invitation) {
        return view(invitation, now());
    }

    private static InvitationView view(Invitation invitation, Instant now) {
        return new InvitationView(invitation, invitation.status(now));
    }

    /** PostgreSQL keeps microseconds: truncating makes what is written match what a later read returns. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
