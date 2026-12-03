// M07-07: a click on a push's tracked link (/r/<token>, signed for the company, the delivery and
// the push). The public click handler asks email links, then broadcasts, then this.
import type pg from 'pg';

/** A click on a push's tracked link: recorded on the delivery (a click means it was delivered). Answers the push's link. */
export async function recordPushClick(client: pg.PoolClient, deliveryId: string, sendId: string, at: Date): Promise<{ url: string | null } | null> {
  const { rows } = await client.query<{ link: string | null }>(
    `UPDATE push.deliveries d SET clicked_at = coalesce(d.clicked_at, $3), status = CASE WHEN d.status = 'sent' THEN 'delivered' ELSE d.status END,
            delivered_at = coalesce(d.delivered_at, $3), updated_at = now()
       FROM push.sends s WHERE d.id = $1 AND d.send_id = $2 AND s.id = d.send_id AND d.status IN ('sent', 'delivered') RETURNING s.link`,
    [deliveryId, sendId, at],
  );
  return rows[0] ? { url: rows[0].link } : null;
}
