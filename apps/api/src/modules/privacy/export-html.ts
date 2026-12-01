// M01-05: the printable page of a person's data export (rendered to PDF by PdfRenderer). Every
// value is escaped; the page holds no script and loads nothing.
const escape = (value: unknown): string =>
  String(value ?? '—').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

type Bundle = {
  generatedAt: string;
  company: string;
  profile: Record<string, unknown>;
  customFields: { key: string; label: string; value: string }[];
  consent: Record<string, unknown>[];
  timeline: Record<string, unknown>[];
  imports: Record<string, unknown>[];
  rightsRequests: Record<string, unknown>[];
};

function table(rows: Record<string, unknown>[], columns: string[]): string {
  if (!rows.length) return '<p class="none">None</p>';
  const cell = (value: unknown) => (typeof value === 'object' && value !== null ? escape(JSON.stringify(value)) : escape(value));
  return `<table><thead><tr>${columns.map((column) => `<th>${escape(column)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${columns.map((column) => `<td dir="auto">${cell(row[column])}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

export function renderExportHtml(data: Bundle, requestNumber: number): string {
  const profile = Object.entries(data.profile).map(([field, value]) => ({ field, value: Array.isArray(value) ? value.join(', ') : value }));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Personal data</title><style>
  body { font-family: -apple-system, 'Segoe UI', 'Noto Sans', 'Noto Sans Arabic', 'Noto Sans Devanagari', Arial, sans-serif; font-size: 10px; color: #1f2933; }
  h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 13px; margin: 18px 0 6px; border-bottom: 1px solid #d8dee4; padding-bottom: 3px; }
  p.meta { color: #52606d; margin: 0 0 12px; } table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { text-align: start; padding: 3px 4px; border-bottom: 1px solid #eef1f4; vertical-align: top; word-break: break-word; } th { background: #f5f7fa; }
  .none { color: #7b8794; }
  </style></head><body>
  <h1>Personal data held by ${escape(data.company)}</h1>
  <p class="meta">Rights request #${requestNumber} · generated ${escape(data.generatedAt)} · WHIN-MKT</p>
  <h2>Profile</h2>${table(profile, ['field', 'value'])}
  <h2>Custom fields</h2>${table(data.customFields, ['label', 'value'])}
  <h2>Consent history</h2>${table(data.consent, ['purpose', 'status', 'source', 'occurredAt', 'notice', 'ip', 'proof'])}
  <h2>Timeline</h2>${table(data.timeline, ['occurredAt', 'type', 'channel', 'source', 'summary'])}
  <h2>Imports</h2>${table(data.imports, ['fileName', 'completedAt'])}
  <h2>Rights requests</h2>${table(data.rightsRequests, ['number', 'type', 'status', 'receivedAt', 'dueOn'])}
  </body></html>`;
}
