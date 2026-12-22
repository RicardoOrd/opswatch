import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { IGNORE_TLS, RESOLVE_IP, STAGING_KEY } from './env';

export interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

const MAX_BODY = 64 * 1024;

/**
 * One raw GET that follows no redirect: the checks on headers, redirects and closed routes need the response as the
 * server sent it, and the browser upgrades http to https on its own. `withKey` sends the staging key, when there is one and
 * the request is https.
 */
export function get(url: string, options: { withKey?: boolean } = {}): Promise<Reply> {
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const headers: Record<string, string> = {};
  // Never over plain http: the key would travel in the clear to whoever listens on port 80
  if (options.withKey !== false && STAGING_KEY !== undefined && target.protocol === 'https:') {
    headers['X-Staging-Key'] = STAGING_KEY;
  }
  return new Promise((resolve, reject) => {
    const request = send(
      target,
      {
        method: 'GET',
        headers,
        timeout: 15_000,
        rejectUnauthorized: !IGNORE_TLS,
        lookup:
          RESOLVE_IP === undefined
            ? undefined
            : (_hostname, lookupOptions, callback) => {
                if (lookupOptions.all) {
                  (callback as unknown as (error: null, addresses: Array<{ address: string; family: number }>) => void)(
                    null,
                    [{ address: RESOLVE_IP, family: 4 }],
                  );
                } else {
                  callback(null, RESOLVE_IP, 4);
                }
              },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_BODY) {
            chunks.push(chunk);
          }
        });
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        response.on('error', reject);
      },
    );
    request.on('timeout', () => request.destroy(new Error(`timeout waiting for ${target.pathname}`)));
    request.on('error', reject);
    request.end();
  });
}

export function header(reply: Reply, name: string): string {
  const value = reply.headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}
