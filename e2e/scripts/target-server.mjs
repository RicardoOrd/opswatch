// Test target of the monitors (docs/testing/testing-strategy.md): an HTTP server on 127.0.0.1 that the engine of the
// application watches in the E2E tests. It needs `opswatch.egress.allowed-private-cidrs=127.0.0.0/8`, which
// e2e/scripts/start-app.sh sets: without it the SSRF policy rejects the loopback.
//
//   E2E_TARGET_PORT  the port (8099). Always >= 1024: the policy only allows 80, 443 and 1024-65535
//
// Routes:
//   /ok              200 right away
//   /slow            200 after 1200 ms (`?ms=N` changes it, up to 10000): above a degraded threshold of 500 ms
//   /fail            500 right away
//   /__health        200, for Playwright to know it is up
//   /__hits          the number of requests the monitors routes have received, as text
import http from 'node:http';

const port = Number(process.env.E2E_TARGET_PORT ?? 8099);
const DEFAULT_SLOW_MS = 1200;
const MAX_SLOW_MS = 10_000;

let hits = 0;

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const reply = (status, body = '') => {
    response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : body);
  };

  switch (url.pathname) {
    case '/__health':
      return reply(200, 'ok');
    case '/__hits':
      return reply(200, String(hits));
    case '/ok':
      hits += 1;
      return reply(200, 'ok');
    case '/fail':
      hits += 1;
      return reply(500, 'fail');
    case '/slow': {
      hits += 1;
      const requested = Number(url.searchParams.get('ms') ?? DEFAULT_SLOW_MS);
      const delay = Number.isFinite(requested) ? Math.min(Math.max(requested, 0), MAX_SLOW_MS) : DEFAULT_SLOW_MS;
      setTimeout(() => reply(200, 'slow'), delay);
      return;
    }
    default:
      return reply(404, 'not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`E2E target listening on http://127.0.0.1:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
