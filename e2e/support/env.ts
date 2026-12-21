/**
 * Where everything is. The application, Mailpit and the ports of the helpers come from the environment so that the
 * same tests run on a developer machine (jar on a side port) and in CI (defaults).
 */
export const APP_URL = process.env.E2E_APP_URL ?? 'http://localhost:8080';

/** The HTTPS test proxy that WebKit goes through (scripts/https-proxy.mjs): WebKit drops `Secure` cookies over http. */
export const HTTPS_PORT = Number(process.env.E2E_HTTPS_PORT ?? 8443);
export const PROXY_URL = `https://localhost:${HTTPS_PORT}`;

/** `ng serve` of frontend/, with its own proxy of /api to the application. */
export const NG_SERVE_URL = process.env.E2E_NG_SERVE_URL ?? 'http://localhost:4200';

export const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8025';

/**
 * The target the monitors of the tests watch (scripts/target-server.mjs): loopback and a port >= 1024, which is what the
 * SSRF policy allows once start-app.sh opens 127.0.0.0/8. The name `localhost` is always rejected: it goes by the IP.
 */
export const TARGET_PORT = Number(process.env.E2E_TARGET_PORT ?? 8099);
export const TARGET_URL = `http://127.0.0.1:${TARGET_PORT}`;
