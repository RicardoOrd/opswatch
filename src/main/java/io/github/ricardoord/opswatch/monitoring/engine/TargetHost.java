package io.github.ricardoord.opswatch.monitoring.engine;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.util.Locale;

/**
 * The key of the limit per host (docs/architecture/monitoring-engine.md): the host of the saved URL, which
 * {@code egress} already normalized when it was saved (lower case, punycode, no trailing dot).
 *
 * <p>The port is not part of it: two ports of one host are one machine. It is a name, not a destination: two names
 * that resolve to the same address do not share a limit, and a redirect to another host does not ask for a permit.
 */
final class TargetHost {

    private TargetHost() {}

    /**
     * @return lower case, without the port or a trailing dot; an IPv6 literal in its canonical form, between
     *     brackets, resolved without DNS
     * @throws IllegalArgumentException if the URI has no host
     */
    static String of(URI url) {
        String host = url.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("The URL has no host");
        }
        host = host.toLowerCase(Locale.ROOT);
        if (host.startsWith("[") && host.endsWith("]")) {
            return literal(host);
        }
        return host.endsWith(".") ? host.substring(0, host.length() - 1) : host;
    }

    /** {@link InetAddress#ofLiteral} never asks DNS; what is not a literal stays as it came. */
    private static String literal(String bracketed) {
        try {
            InetAddress address = InetAddress.ofLiteral(bracketed.substring(1, bracketed.length() - 1));
            // An IPv4-mapped address comes back as the IPv4 one: the same machine, the same key as its dotted form
            return address instanceof Inet6Address ? "[" + address.getHostAddress() + "]" : address.getHostAddress();
        } catch (IllegalArgumentException ex) {
            return bracketed;
        }
    }
}
