// HTTPS proxy for the tests (docs/testing/testing-strategy.md). WebKit discards `Secure` cookies over plain http, and the
// refresh cookie (`opswatch_refresh`) is Secure, so the WebKit project reaches the application through this proxy.
//
// The certificate is self-signed, made with openssl when the proxy starts, in a temporary directory that is deleted
// as soon as the key and the certificate are in memory: no key is ever kept on disk, and none goes in the repository.
// The tests that use it set ignoreHTTPSErrors, and only those.
//
//   E2E_APP_URL     the application to forward to (http://localhost:8080)
//   E2E_HTTPS_PORT  the port of the proxy (8443)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const target = new URL(process.env.E2E_APP_URL ?? 'http://localhost:8080');
const port = Number(process.env.E2E_HTTPS_PORT ?? 8443);

function selfSignedCertificate() {
  const dir = mkdtempSync(join(tmpdir(), 'opswatch-e2e-proxy-'));
  try {
    const keyFile = join(dir, 'key.pem');
    const certFile = join(dir, 'cert.pem');
    const result = spawnSync(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', keyFile, '-out', certFile, '-days', '1',
        '-subj', '/CN=localhost',
        '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ],
      { encoding: 'utf8', env: { ...process.env, MSYS2_ARG_CONV_EXCL: '*' } },
    );
    if (result.status !== 0) {
      throw new Error(`openssl failed (${result.status}): ${result.error ?? result.stderr}`);
    }
    return { key: readFileSync(keyFile), cert: readFileSync(certFile) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const server = https.createServer(selfSignedCertificate(), (req, res) => {
  // Readiness for Playwright's webServer: answered here, without touching the application
  if (req.url === '/__proxy_health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
    return;
  }
  const upstream = http.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path: req.url,
      // The Host and the Origin of the browser go through untouched: refresh and logout look at the Origin
      headers: { ...req.headers, connection: 'close' },
    },
    (upstreamResponse) => {
      res.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(res);
    },
  );
  upstream.on('error', (error) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain' });
    }
    res.end(`Proxy error: ${error.message}`);
  });
  req.pipe(upstream);
});

server.listen(port, () => {
  console.log(`HTTPS proxy on https://localhost:${port} -> ${target.origin}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
