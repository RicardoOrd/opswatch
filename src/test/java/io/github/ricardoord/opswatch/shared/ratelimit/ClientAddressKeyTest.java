package io.github.ricardoord.opswatch.shared.ratelimit;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ClientAddressKeyTest {

    @ParameterizedTest
    @CsvSource({
        "203.0.113.10,                   203.0.113.10",
        "::ffff:203.0.113.10,            203.0.113.10",
        "2001:db8:1:2::1,                20010db800010002/64",
        "2001:0db8:0001:0002:aaaa::ffff, 20010db800010002/64",
        "0:0:0:0:0:0:0:1,                0000000000000000/64",
        "not-an-address,                 not-an-address"
    })
    void keysAddresses(String address, String key) {
        assertThat(ClientAddressKey.of(address)).isEqualTo(key);
    }
}
