package io.github.ricardoord.opswatch.shared.ratelimit;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.util.HexFormat;

/** The key under which the rate limits by client address keep a client. */
public final class ClientAddressKey {

    private ClientAddressKey() {}

    /**
     * An IPv4 address as is. An IPv6 address by its /64 prefix, the usual allocation to a single customer: otherwise an
     * attacker would get a fresh bucket for each of its 2^64 addresses. Anything that is not an IP literal as it came.
     */
    public static String of(String clientAddress) {
        InetAddress address;
        try {
            address = InetAddress.ofLiteral(clientAddress);
        } catch (IllegalArgumentException ex) {
            return clientAddress;
        }
        if (address instanceof Inet6Address) {
            return HexFormat.of().formatHex(address.getAddress(), 0, 8) + "/64";
        }
        return address.getHostAddress();
    }
}
