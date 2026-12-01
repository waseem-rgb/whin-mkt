// M00-10 security review: which addresses a live link may call, and calling only the address that
// was checked (the approach of WHIN-Finance's webhooks/url-policy.ts, copied, not imported).
// - http(s) only (https only in production), no user:password, query or fragment, no redirects;
// - the name is resolved and EVERY answer must be public: never loopback, private, link-local
//   (169.254.169.254), CGNAT, multicast, unspecified, IPv4-mapped IPv6, IPv6 ULA or link-local;
// - the connection then goes to the checked address (pinned; Host header and TLS name kept), so a
//   name cannot change its answer between the check and the call (DNS rebinding);
// - local mode only: INTEGRATIONS_ALLOW_PRIVATE_HOSTS ("localhost:4000,…") may name addresses on
//   this machine (a local WHIN-Finance). Production refuses that setting (config.ts).
// Checked when the address is saved AND before every call. A refusal is one generic answer.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';

/** True for an IPv4 or IPv6 address that must never be called from here. */
export function isInternalAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isInternalAddress(mapped[1]!);
  // IPv4-mapped in hex form (::ffff:7f00:1) or any other ::ffff: address: never.
  if (/^::ffff:/i.test(address)) return true;
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(address) === 6) {
    const lower = address.toLowerCase();
    return (
      lower === '::' ||
      lower === '::1' ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('ff') ||
      // NAT64 / IPv4-compatible forms that can reach internal IPv4.
      lower.startsWith('64:ff9b:') ||
      /^::\d+\.\d+\.\d+\.\d+$/.test(lower)
    );
  }
  return true;
}

/** The address a call may go to: the one that was checked. */
export type CheckedTarget = { url: URL; address: string; family: 4 | 6 };

export type UrlPolicyOptions = { production: boolean; allowPrivateHosts: readonly string[] };

export class AddressNotAllowed extends Error {
  override name = 'AddressNotAllowed';
}

/** Parses and checks an address; throws AddressNotAllowed (never says why to the caller). */
export async function checkAddress(text: string, options: UrlPolicyOptions): Promise<CheckedTarget> {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new AddressNotAllowed('not a URL');
  }
  if (url.username || url.password || url.search || url.hash) throw new AddressNotAllowed('credentials, query or fragment');
  if (url.protocol !== 'https:' && (options.production || url.protocol !== 'http:')) throw new AddressNotAllowed('scheme');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const allowListed = !options.production && options.allowPrivateHosts.includes(hostAndPort(url));
  let answers: { address: string; family: number }[];
  if (isIP(host)) answers = [{ address: host, family: isIP(host) }];
  else {
    try {
      answers = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw new AddressNotAllowed('name does not resolve');
    }
  }
  if (answers.length === 0) throw new AddressNotAllowed('no address');
  if (!allowListed && answers.some((answer) => isInternalAddress(answer.address))) throw new AddressNotAllowed('internal address');
  const first = answers[0]!;
  return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}

/** "host:port" as the allow-list names it (the default port written out). */
function hostAndPort(url: URL): string {
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return `${url.hostname.toLowerCase()}:${port}`;
}

export type PinnedAnswer = { status: number; body: string };

/**
 * GET base URL + path, connecting only to the checked address. No redirects are followed (a 3xx
 * is returned as is); the answer is read up to 64 KB; the whole call ends after `timeoutMs`.
 */
export function pinnedGet(target: CheckedTarget, path: string, headers: Record<string, string>, timeoutMs: number): Promise<PinnedAnswer> {
  const base = target.url.pathname.replace(/\/+$/, '');
  const pinned: LookupFunction = (_hostname, options, callback) => {
    if ((options as { all?: boolean }).all) (callback as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: target.address, family: target.family }]);
    else callback(null, target.address, target.family);
  };
  const secure = target.url.protocol === 'https:';
  const host = target.url.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http).request(
      {
        protocol: target.url.protocol,
        hostname: host,
        port: target.url.port || (secure ? 443 : 80),
        path: `${base}${path}`,
        method: 'GET',
        headers: { ...headers, host: target.url.host },
        lookup: pinned,
        agent: false,
        ...(secure && !isIP(host) ? { servername: host } : {}),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 64 * 1024) {
            request.destroy(new Error('answer too large'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          clearTimeout(timer);
          resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
        });
        response.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      },
    );
    const timer = setTimeout(() => request.destroy(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), timeoutMs);
    request.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    request.end();
  });
}
