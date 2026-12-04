// M14-03: the ticket code of a registration and what is stored of it. Signed (HMAC-SHA256 of the
// company, the registration and the ticket version with the API secret), 132 bits, never stored;
// only its SHA-256 is kept and sent to check-in devices (WD-191). No relative imports: the seed
// script makes its sample tickets with this file too.
import { createHash, createHmac } from 'node:crypto';

/** The ticket code of a registration. */
export function ticketCode(secret: string, tenantId: string, registrationId: string, version: number): string {
  return createHmac('sha256', secret).update(`event-ticket:${tenantId}:${registrationId}:${version}`).digest('base64url').slice(0, 22);
}

/** What is stored and what check-in devices compare: the SHA-256 of the code (hex). */
export function ticketHash(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}
