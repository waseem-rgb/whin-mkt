import type { Language } from '../../errors/messages.js';
import type { AuditEntry } from './audit.service.js';

/** Tells Excel the file is UTF-8, so Arabic and Hindi show correctly. */
export const BYTE_ORDER_MARK = '﻿';

const HEADERS = {
  en: ['Time (UTC)', 'Time ({zone})', 'Actor type', 'Who', 'Agent', 'Action', 'Record type', 'Record ID', 'Record', 'Before', 'After', 'Request ID', 'Client address'],
  ar: ['الوقت (UTC)', 'الوقت ({zone})', 'نوع المنفّذ', 'من', 'الوكيل', 'الإجراء', 'نوع السجل', 'معرّف السجل', 'السجل', 'قبل', 'بعد', 'معرّف الطلب', 'عنوان العميل'],
  hi: ['समय (UTC)', 'समय ({zone})', 'करने वाले का प्रकार', 'किसने', 'एजेंट', 'कार्य', 'रिकॉर्ड का प्रकार', 'रिकॉर्ड ID', 'रिकॉर्ड', 'पहले', 'बाद में', 'अनुरोध ID', 'क्लाइंट पता'],
} as const satisfies Record<Language, readonly string[]>;

/** "2026-12-01 15:30:00" in the given time zone. */
function localTime(iso: string, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

/**
 * The log as a CSV file that opens correctly in Excel (UTF-8 with a byte order mark). Codes
 * (action, record type, actor type) stay codes so the file can be filtered reliably.
 */
export function auditCsv(entries: AuditEntry[], language: Language, timeZone: string): string {
  const header = HEADERS[language].map((title) => title.replace('{zone}', timeZone));
  const rows = entries.map((entry) => [
    entry.occurredAt,
    localTime(entry.occurredAt, timeZone),
    entry.actor.type,
    entry.actor.name ?? '',
    entry.actor.agentName ?? '',
    entry.action,
    entry.record.type,
    entry.record.id ?? '',
    entry.record.label ?? '',
    entry.before ? JSON.stringify(entry.before) : '',
    entry.after ? JSON.stringify(entry.after) : '',
    entry.requestId ?? '',
    entry.clientAddress ?? '',
  ]);
  return `${BYTE_ORDER_MARK}${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/**
 * One quoted cell. A value starting with =, +, -, @ (or a tab or return) could run as a formula
 * in a spreadsheet, so it gets a leading apostrophe.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
