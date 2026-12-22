package io.github.ricardoord.opswatch.shared.config;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * Refuses to start a deployed environment (profiles {@code staging} or {@code production}, both in the
 * {@code deployed} group) with configuration that is only acceptable for development. See
 * docs/devops/environments.md#salvaguardas-de-arranque.
 *
 * <p>A missing JWT key already stops every environment (validation of {@code JwtProperties}), and so does one shorter
 * than 2048 bits ({@code JwtKeys}). So does a missing active encryption key, or one that is not 32 bytes
 * ({@code EncryptionProperties}). So does a missing fingerprint key, or one that is not 32 bytes ({@code Fingerprints}).
 */
@Component
public class DeploymentGuardrails implements SmartInitializingSingleton {

    static final String DEPLOYED = "deployed";
    static final String PRODUCTION = "production";
    static final int MIN_BCRYPT_STRENGTH = 12;
    static final String STARTTLS_REQUIRED = "mail.smtp.starttls.required";

    private final Environment environment;

    public DeploymentGuardrails(Environment environment) {
        this.environment = environment;
    }

    @Override
    public void afterSingletonsInstantiated() {
        List<String> violations = violations();
        if (!violations.isEmpty()) {
            throw new IllegalStateException(
                    "Unsafe configuration for a deployed environment:\n - " + String.join("\n - ", violations));
        }
    }

    List<String> violations() {
        List<String> violations = new ArrayList<>();
        if (!environment.acceptsProfiles(Profiles.of(DEPLOYED))) {
            return violations;
        }
        boolean production = environment.acceptsProfiles(Profiles.of(PRODUCTION));

        String corsOrigins = environment.getProperty("opswatch.security.cors.allowed-origins", "");
        if (Arrays.stream(corsOrigins.split(",")).map(String::trim).anyMatch("*"::equals)) {
            violations.add("opswatch.security.cors.allowed-origins must not contain '*'");
        }

        String ddlAuto = environment.getProperty("spring.jpa.hibernate.ddl-auto", "none");
        if (!ddlAuto.equals("validate") && !ddlAuto.equals("none")) {
            violations.add("spring.jpa.hibernate.ddl-auto must be 'validate' or 'none', not '" + ddlAuto + "'");
        }

        if (!environment.getProperty("spring.flyway.clean-disabled", Boolean.class, true)) {
            violations.add("spring.flyway.clean-disabled must be true");
        }

        for (String required : List.of("spring.datasource.url", "spring.datasource.password")) {
            if (!StringUtils.hasText(environment.getProperty(required))) {
                violations.add(required + " must be set");
            }
        }

        // Every instance sends emails (the registration, the notices), so the transport needs its server and sender.
        // The binding of MailProperties would also fail, but only with a message about one property of the bean
        for (String required : List.of("spring.mail.host", "opswatch.mail.from")) {
            if (!StringUtils.hasText(environment.getProperty(required))) {
                violations.add(required + " must be set");
            }
        }

        // The link of an account email carries a token in its fragment: only over TLS. Empty means no link
        String webBaseUrl = environment.getProperty("opswatch.web.base-url", "");
        if (StringUtils.hasText(webBaseUrl) && !webBaseUrl.startsWith("https://")) {
            violations.add("opswatch.web.base-url must be an https URL when it is set");
        }

        // The URL of List-Unsubscribe is called by the mail provider and carries a token: RFC 8058 requires https
        String apiBaseUrl = environment.getProperty("opswatch.api.base-url", "");
        if (StringUtils.hasText(apiBaseUrl) && !apiBaseUrl.startsWith("https://")) {
            violations.add("opswatch.api.base-url must be an https URL when it is set");
        }

        // The rate limits key on the client address. With "framework" any client could choose it in X-Forwarded-For,
        // and with Tomcat's default proxies any private address could, including every other container of the host
        String forwardHeaders = environment.getProperty("server.forward-headers-strategy", "");
        if (!forwardHeaders.equalsIgnoreCase("native")) {
            violations.add("server.forward-headers-strategy must be 'native'");
        }
        String proxies = environment.getProperty("server.tomcat.remoteip.internal-proxies", "");
        if (!proxies.contains("/")) {
            violations.add("server.tomcat.remoteip.internal-proxies must be the address of the reverse proxy in CIDR "
                    + "notation, like 172.30.0.2/32");
        }

        // Tokens are only as trustworthy as the issuer they name, and the client only reaches it over TLS
        String issuer = environment.getProperty("opswatch.security.jwt.issuer", "");
        if (!issuer.startsWith("https://")) {
            violations.add("opswatch.security.jwt.issuer must be an https URL");
        }

        // The tests hash with cost 4 for speed: that value must never reach a real environment
        int bcryptStrength = environment.getProperty(
                "opswatch.security.password.bcrypt-strength", Integer.class, MIN_BCRYPT_STRENGTH);
        if (bcryptStrength < MIN_BCRYPT_STRENGTH) {
            violations.add("opswatch.security.password.bcrypt-strength must be at least " + MIN_BCRYPT_STRENGTH);
        }

        if (production) {
            boolean swaggerEnabled = environment.getProperty("springdoc.swagger-ui.enabled", Boolean.class, true);
            boolean docsPublic = environment.getProperty("opswatch.api.docs-public", Boolean.class, false);
            if (swaggerEnabled && !docsPublic) {
                violations.add("Swagger UI must be disabled in production unless opswatch.api.docs-public=true");
            }
            if (StringUtils.hasText(environment.getProperty("opswatch.egress.allowed-private-cidrs"))) {
                violations.add("opswatch.egress.allowed-private-cidrs must be empty in production");
            }
            // Credentials and emails would cross the network in the clear if the server did not offer STARTTLS. Not in
            // staging: the ZAP scan sends to Mailpit, which has no TLS
            if (!smtpRequiresStartTls()) {
                violations.add("spring.mail.properties.[" + STARTTLS_REQUIRED + "] must be true in production");
            }
        }
        return violations;
    }

    /**
     * Binds the map as {@code MailProperties} does: the key has dots, which the bracket syntax of a YAML file
     * ({@code "[mail.smtp.starttls.required]"}) and an environment variable write differently, and
     * {@code Environment.getProperty} with the dotted name would find only one of them.
     */
    private boolean smtpRequiresStartTls() {
        Map<String, String> properties = Binder.get(environment)
                .bind("spring.mail.properties", Bindable.mapOf(String.class, String.class))
                .orElseGet(Map::of);
        return Boolean.parseBoolean(properties.get(STARTTLS_REQUIRED));
    }
}
