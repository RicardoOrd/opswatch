package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.notification.domain.ConfirmationStatus;
import io.github.ricardoord.opswatch.notification.domain.RecipientConfirmation;
import io.github.ricardoord.opswatch.notification.domain.RecipientConfirmationRepository;
import io.github.ricardoord.opswatch.notification.domain.RecipientConfirmationRepository.Attached;
import io.github.ricardoord.opswatch.notification.domain.RecipientConfirmationRepository.Requests;
import io.github.ricardoord.opswatch.organization.OrganizationDirectory;
import io.github.ricardoord.opswatch.shared.crypto.Fingerprints;
import io.github.ricardoord.opswatch.shared.crypto.SecretCipher;
import io.github.ricardoord.opswatch.shared.error.RateLimitExceededException;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import io.github.ricardoord.opswatch.shared.lock.AdvisoryLocks;
import io.github.ricardoord.opswatch.shared.lock.LockSpace;
import io.github.ricardoord.opswatch.shared.ratelimit.ClientAddressKey;
import io.github.ricardoord.opswatch.shared.ratelimit.KeyedRateLimiter;
import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import io.github.ricardoord.opswatch.shared.security.EmailHash;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Whether an address of an email channel agreed to receive the notices (T-35). A channel only sends to an address whose
 * confirmation is {@code CONFIRMED}, or that now belongs to a member of the organization with a verified email; the
 * members are worked out every time and never stored, so a member who leaves stops receiving at once.
 *
 * <p>There is one confirmation per organization and address, shared by every channel of the organization. The address
 * is sealed with {@link SecretCipher} and found by a keyed fingerprint ({@link Fingerprints}).
 *
 * <p>Asking and sending are separate, like resending and sending an invitation. {@link #sync} asks inside the
 * transaction that creates or changes the channel: it stamps the request on the row, which kills the token of any
 * earlier one, and publishes {@link RecipientConfirmationRequested}. {@code RecipientConfirmationListener} sends the email
 * after the commit, with a new token, only if that request is still the current one.
 *
 * <p>What keeps this from becoming a way to send email to strangers: an address is asked for at most once in
 * {@code request-interval} per organization (one {@code UPDATE} with the condition), and an organization and a user ask
 * for at most {@code rate-limit-per-*} per period. The budgets are counted in the database, over {@code requested_at}
 * and {@code requested_by}, with the organization's advisory lock held: the decision is made inside the transaction,
 * and a transaction that rolls back spends nothing.
 */
@Service
@EnableConfigurationProperties(RecipientProperties.class)
public class RecipientConfirmations {

    static final String TOKEN_PREFIX = RecipientConfirmationEmails.TOKEN_PREFIX;

    /** What the fingerprint of an address is for: it keeps it from matching the fingerprint of another use. */
    static final String FINGERPRINT_PURPOSE = "notification.recipient";

    /** The associated data of the sealed address, followed by the id of its row. */
    static final String ADDRESS_PURPOSE = "recipient_confirmations.address:";

    private static final String PER_ORGANIZATION = "per-organization";
    private static final String PER_USER = "per-user";

    private static final Logger log = LoggerFactory.getLogger(RecipientConfirmations.class);

    private final RecipientConfirmationRepository confirmations;
    private final OrganizationDirectory organizations;
    private final Fingerprints fingerprints;
    private final SecretCipher cipher;
    private final AdvisoryLocks locks;
    private final RecipientProperties properties;
    private final ApplicationEventPublisher events;
    private final IdGenerator ids;
    private final Clock clock;
    private final KeyedRateLimiter confirmPerIp;

    RecipientConfirmations(
            RecipientConfirmationRepository confirmations,
            OrganizationDirectory organizations,
            Fingerprints fingerprints,
            SecretCipher cipher,
            AdvisoryLocks locks,
            RecipientProperties properties,
            ApplicationEventPublisher events,
            IdGenerator ids,
            Clock clock) {
        this.confirmations = confirmations;
        this.organizations = organizations;
        this.fingerprints = fingerprints;
        this.cipher = cipher;
        this.locks = locks;
        this.properties = properties;
        this.events = events;
        this.ids = ids;
        this.clock = clock;
        this.confirmPerIp = new KeyedRateLimiter(properties.confirmPerIp(), clock);
    }

    /**
     * Makes the channel reference the confirmation of each address (creating the ones that do not exist, with the
     * organization's advisory lock held until the transaction ends) and asks for the ones that need it, within the
     * budget. Needs the channel row to exist already: the references point to it.
     *
     * <p>It asks for an address that is {@code PENDING}, does not belong to a verified member, and was not asked for in
     * the last {@code request-interval}. The addresses that do not fit in the budget stay pending, without a request, and
     * can be asked for later with a resend.
     *
     * @param addresses normalized, without repetitions
     * @param actorId who changes the channel: the user whose budget pays for the requests
     * @throws org.springframework.transaction.IllegalTransactionStateException if there is no transaction
     */
    @Transactional(propagation = Propagation.MANDATORY)
    Outcome sync(UUID organizationId, UUID channelId, List<String> addresses, UUID actorId) {
        // The same lock the creation of a channel takes: taking it again in one transaction is harmless
        locks.lock(LockSpace.CHANNELS_OF_ORGANIZATION, organizationId);
        Instant now = now();
        Map<RecipientConfirmation, String> rows = new HashMap<>();
        List<RecipientConfirmation> inOrder = new ArrayList<>();
        for (String address : addresses) {
            UUID candidateId = ids.next();
            RecipientConfirmation row = confirmations.findOrCreate(
                    candidateId,
                    organizationId,
                    fingerprints.of(FINGERPRINT_PURPOSE, address),
                    cipher.encrypt(address.getBytes(StandardCharsets.UTF_8), ADDRESS_PURPOSE + candidateId),
                    now);
            rows.put(row, address);
            inOrder.add(row);
        }
        confirmations.replaceReferences(
                channelId, inOrder.stream().map(RecipientConfirmation::id).toList());
        return ask(organizationId, channelId, actorId, now, inOrder, rows);
    }

    /** The addresses that need a request, and as many as the budget lets be asked for. */
    private Outcome ask(
            UUID organizationId,
            UUID channelId,
            UUID actorId,
            Instant now,
            List<RecipientConfirmation> inOrder,
            Map<RecipientConfirmation, String> addresses) {
        Instant notAskedSince = now.minus(properties.requestInterval());
        @Nullable Set<String> members = null;
        List<RecipientConfirmation> due = new ArrayList<>();
        for (RecipientConfirmation row : inOrder) {
            boolean askedRecently =
                    row.requestedAt() != null && row.requestedAt().isAfter(notAskedSince);
            if (row.status() != ConfirmationStatus.PENDING || askedRecently) {
                continue;
            }
            if (members == null) {
                members = organizations.verifiedMemberEmails(organizationId);
            }
            if (!members.contains(addresses.get(row))) {
                due.add(row);
            }
        }
        if (due.isEmpty()) {
            return new Outcome(0, 0, Duration.ZERO);
        }

        RateLimit organizationLimit = properties.rateLimitPerOrganization();
        RateLimit userLimit = properties.rateLimitPerUser();
        Requests organizationRequests =
                confirmations.requestsOfOrganizationSince(organizationId, now.minus(organizationLimit.period()));
        Requests userRequests = confirmations.requestsOfUserSince(actorId, now.minus(userLimit.period()));
        long organizationRoom = Math.max(0, organizationLimit.capacity() - organizationRequests.count());
        long userRoom = Math.max(0, userLimit.capacity() - userRequests.count());
        long room = Math.min(organizationRoom, userRoom);

        int requested = 0;
        for (RecipientConfirmation row : due) {
            if (room == 0) {
                break;
            }
            if (confirmations.request(row.id(), now, notAskedSince, actorId)) {
                room--;
                requested++;
                events.publishEvent(new RecipientConfirmationRequested(row.id(), channelId, now));
                logRequested(actorId, organizationId, channelId, row.id(), addresses.get(row));
            }
        }
        int skipped = due.size() - requested;
        Duration retryAfter = Duration.ZERO;
        if (room == 0 && skipped > 0) {
            // The budget ran out: the reason is the scope with the least room, the organization's if they tie
            boolean organizationRanOut = organizationRoom <= userRoom;
            logRateLimited(organizationRanOut ? PER_ORGANIZATION : PER_USER, actorId, organizationId, channelId);
            if (requested == 0) {
                retryAfter = retryAfter(
                        now,
                        organizationRoom == 0 ? organizationRequests : null,
                        organizationLimit.period(),
                        userRoom == 0 ? userRequests : null,
                        userLimit.period());
            }
        }
        return new Outcome(requested, skipped, retryAfter);
    }

    /**
     * Which of {@code addresses} are confirmed or belong to a member of the organization with a verified email, now: the
     * only ones a channel may send to. One query for the members and one for the confirmations, whatever the number of
     * addresses. A list of channels asks once for all of theirs.
     *
     * @param addresses normalized
     */
    public Set<String> deliverable(UUID organizationId, Collection<String> addresses) {
        if (addresses.isEmpty()) {
            return Set.of();
        }
        Set<String> members = organizations.verifiedMemberEmails(organizationId);
        Set<String> deliverable = new LinkedHashSet<>();
        Map<String, String> byFingerprint = new HashMap<>();
        List<byte[]> toLookUp = new ArrayList<>();
        for (String address : addresses) {
            if (members.contains(address)) {
                deliverable.add(address);
            } else {
                byte[] fingerprint = fingerprints.of(FINGERPRINT_PURPOSE, address);
                byFingerprint.put(HexFormat.of().formatHex(fingerprint), address);
                toLookUp.add(fingerprint);
            }
        }
        for (String fingerprint : confirmations.confirmedAmong(organizationId, toLookUp)) {
            deliverable.add(byFingerprint.get(fingerprint));
        }
        return Set.copyOf(deliverable);
    }

    /**
     * Confirms the address whose token this is. The token works once and expires; every way it can fail answers alike,
     * so the response tells nothing about which tokens exist. Public, so it is limited by client address first.
     *
     * @param token as sent: a wrong shape never reaches the database
     * @param clientAddress for the rate limit and the security log
     * @throws InvalidRecipientTokenException for every token that cannot be used (400)
     * @throws RateLimitExceededException if the address tried too many times (429)
     */
    public void confirm(String token, String clientAddress) {
        confirmPerIp.consume(ClientAddressKey.of(clientAddress), () -> logRateLimitedByAddress(clientAddress));
        if (!OpaqueTokens.hasShape(token, TOKEN_PREFIX)) {
            throw failed(new InvalidRecipientTokenException("malformed"), clientAddress);
        }
        byte[] tokenHash = OpaqueTokens.sha256(token);
        Instant now = now();
        Optional<RecipientConfirmation> confirmed = confirmations.confirm(tokenHash, now);
        if (confirmed.isEmpty()) {
            String reason = confirmations.hasExpiredToken(tokenHash, now) ? "expired" : "unknown";
            throw failed(new InvalidRecipientTokenException(reason), clientAddress);
        }
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "notification.recipient.confirmed")
                .addKeyValue("organization.id", confirmed.get().organizationId())
                .addKeyValue("confirmation.id", confirmed.get().id())
                .addKeyValue("client.address", clientAddress)
                .log("Recipient confirmed");
    }

    /**
     * Gives the confirmation that was asked for at the instant of the event the hash of the token that is about to be
     * emailed, and opens the address it goes to. Empty if the request was replaced, the address was confirmed or the
     * channel is gone.
     */
    Optional<Dispatch> attachToken(RecipientConfirmationRequested event, String token) {
        Instant expiresAt = now().plus(properties.ttl());
        Optional<Attached> attached = confirmations.attachToken(
                event.confirmationId(), event.channelId(), event.requestedAt(), OpaqueTokens.sha256(token), expiresAt);
        return attached.map(row -> new Dispatch(
                new String(
                        cipher.decrypt(row.addressCiphertext(), ADDRESS_PURPOSE + event.confirmationId()),
                        StandardCharsets.UTF_8),
                row.organizationId(),
                row.channelName(),
                expiresAt));
    }

    /**
     * How long until a request that counts leaves the period: the oldest of the scopes that have no room, the longest
     * wait of them. At least a second.
     */
    private static Duration retryAfter(
            Instant now,
            @Nullable Requests organization,
            Duration organizationPeriod,
            @Nullable Requests user,
            Duration userPeriod) {
        Duration wait = Duration.ofSeconds(1);
        for (Duration candidate :
                List.of(untilFree(now, organization, organizationPeriod), untilFree(now, user, userPeriod))) {
            if (candidate.compareTo(wait) > 0) {
                wait = candidate;
            }
        }
        return wait;
    }

    private static Duration untilFree(Instant now, @Nullable Requests requests, Duration period) {
        if (requests == null || requests.oldest() == null) {
            return Duration.ZERO;
        }
        return Duration.between(now, requests.oldest().plus(period));
    }

    /** What the email needs: where it goes, what it is for and until when the token works. */
    record Dispatch(String address, UUID organizationId, String channelName, Instant expiresAt) {

        /** Never the address: logs and error reports carry the toString of what they hold. */
        @Override
        public String toString() {
            return "Dispatch[organizationId=" + organizationId + "]";
        }
    }

    /**
     * @param requested confirmations asked for now
     * @param notRequested addresses that needed a request and did not fit in the budget
     * @param retryAfter when the budget has room again; only if nothing at all was asked for
     */
    record Outcome(int requested, int notRequested, Duration retryAfter) {

        boolean outOfBudget() {
            return requested == 0 && notRequested > 0;
        }
    }

    private static void logRequested(
            UUID actorId, UUID organizationId, UUID channelId, UUID confirmationId, String address) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "notification.recipient.confirmation_requested")
                .addKeyValue("user.id", actorId)
                .addKeyValue("organization.id", organizationId)
                .addKeyValue("channel.id", channelId)
                .addKeyValue("confirmation.id", confirmationId)
                .addKeyValue("recipient.email.hash", EmailHash.of(address))
                .log("Recipient confirmation requested");
    }

    /** A security event (docs/devops/observability.md#eventos-de-seguridad). */
    private static void logRateLimited(String reason, UUID actorId, UUID organizationId, UUID channelId) {
        log.atWarn()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "notification.recipient.rate_limited")
                .addKeyValue("event.reason", reason)
                .addKeyValue("user.id", actorId)
                .addKeyValue("organization.id", organizationId)
                .addKeyValue("channel.id", channelId)
                .log("Rate limit {} of recipient confirmations reached", reason);
    }

    private static void logRateLimitedByAddress(String clientAddress) {
        log.atWarn()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "notification.recipient.rate_limited")
                .addKeyValue("event.reason", "per-ip")
                .addKeyValue("client.address", clientAddress)
                .log("Rate limit per-ip of recipient confirmations reached");
    }

    private static InvalidRecipientTokenException failed(InvalidRecipientTokenException ex, String clientAddress) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "notification.recipient.confirm_failed")
                .addKeyValue("event.reason", ex.reason())
                .addKeyValue("client.address", clientAddress)
                .log("Recipient confirmation token rejected");
        return ex;
    }

    /** PostgreSQL keeps microseconds: truncating makes what is written match what a later read returns. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
