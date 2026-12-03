// M11-01: the receipt a public form answer gets back when it was linked to a contact. The brand's
// site script may hand it in (with the visitor's consent) to link the visit history to that contact.
// Signed, for one answer, valid 30 minutes; it names the answer, never the contact.
import { createHmac, timingSafeEqual } from 'node:crypto';

const VALID_MS = 30 * 60_000;
const RECEIPT = /^fr1\.([0-9a-f-]{36})\.([0-9a-f-]{36})\.(\d{10,13})\.([A-Za-z0-9_-]{43})$/;

function signature(secret: string, tenantId: string, submissionId: string, expires: number): string {
  return createHmac('sha256', secret).update(`form-receipt:${tenantId}:${submissionId}:${expires}`).digest('base64url');
}

export function formReceipt(secret: string, tenantId: string, submissionId: string, now = new Date()): string {
  const expires = now.getTime() + VALID_MS;
  return `fr1.${tenantId}.${submissionId}.${expires}.${signature(secret, tenantId, submissionId, expires)}`;
}

export function readFormReceipt(secret: string, value: unknown, now = new Date()): { tenantId: string; submissionId: string } | null {
  if (typeof value !== 'string') return null;
  const match = RECEIPT.exec(value);
  if (!match) return null;
  const [, tenantId, submissionId, expiresText, given] = match as unknown as [string, string, string, string, string];
  const expires = Number(expiresText);
  if (!(expires > now.getTime())) return null;
  const wanted = Buffer.from(signature(secret, tenantId, submissionId, expires));
  const got = Buffer.from(given);
  if (wanted.length !== got.length || !timingSafeEqual(wanted, got)) return null;
  return { tenantId, submissionId };
}
