// M07-03: clicks on a broadcast's tracked link. The address is the M06-05 one (/r/<token>, signed
// for the company, the recipient row and the link); the public click handler asks the email send
// links first and then these. It records the click on the recipient and answers the address
// recorded for that link of that broadcast (never anything from the request: no open redirect).
import type pg from 'pg';

export async function recordBroadcastClick(client: pg.PoolClient, recipientId: string, linkId: string, at: Date): Promise<{ url: string; clickId: string } | null> {
  const found = await client.query<{ url: string; broadcast_id: string }>(
    `SELECT l.url, l.broadcast_id FROM messaging.broadcast_links l JOIN messaging.broadcast_recipients r ON r.broadcast_id = l.broadcast_id WHERE l.id = $1 AND r.id = $2`,
    [linkId, recipientId],
  );
  const row = found.rows[0];
  if (!row) return null;
  const { rows } = await client.query<{ id: string }>(`INSERT INTO messaging.broadcast_clicks (broadcast_id, recipient_id, link_id, clicked_at) VALUES ($1, $2, $3, $4) RETURNING id`, [row.broadcast_id, recipientId, linkId, at]);
  await client.query(`UPDATE messaging.broadcast_recipients SET clicked_at = coalesce(clicked_at, $2), updated_at = now() WHERE id = $1`, [recipientId, at]);
  return { url: row.url, clickId: rows[0]!.id };
}
