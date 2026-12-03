// M08-02 (and M06-02's sent emails): public, unguessable, cacheable addresses for library pictures.
// A published landing page and a sent email can only show pictures a visitor's browser may fetch
// without signing in. `publicImages` makes (or reuses) one token per asset and rendition and gives
// back its path; GET /v1/public/assets/<token> serves exactly that rendition while the asset exists.
// Only raster pictures (PNG, JPEG, WebP, GIF) are served: an SVG original is served as its raster
// rendition (WD-33: SVG is never shown inline).
import { randomBytes } from 'node:crypto';
import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { Public } from '../identity/session-context.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const RASTER = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const TOKEN = /^pa_[A-Za-z0-9_-]{24,48}$/;

export type PublicImage = { url: string; width: number | null; height: number | null };

/**
 * The public paths of pictures (inside the company's transaction). `prefer` is the rendition wanted
 * ("original" for pages, "email" for emails, "og" for link previews); when the asset has no such raster
 * file the email rendition is used. Archived pictures still work (a published page keeps showing
 * them); deleted ones are gone. `brandId`: pictures of another brand are left out.
 */
export async function publicImages(client: Pick<pg.PoolClient, 'query'>, assetIds: string[], options: { prefer: 'original' | 'email' | 'og'; brandId: string | null; prefix?: string; activeOnly?: boolean }): Promise<Record<string, PublicImage>> {
  if (!assetIds.length) return {};
  const { rows } = await client.query<{ asset_id: string; brand_id: string | null; variant: string; content_type: string; width: number | null; height: number | null }>(
    `SELECT a.id AS asset_id, a.brand_id, f.variant, f.content_type, f.width, f.height
       FROM content.assets a JOIN content.asset_files f ON f.asset_id = a.id
      WHERE a.id = ANY($1::uuid[]) AND a.kind = 'image' AND ($2::boolean IS FALSE OR a.status = 'active')`,
    [assetIds, options.activeOnly === true],
  );
  const out: Record<string, PublicImage> = {};
  for (const id of assetIds) {
    const files = rows.filter((row) => row.asset_id === id && RASTER.includes(row.content_type));
    if (!files.length || (options.brandId && files[0]!.brand_id !== null && files[0]!.brand_id !== options.brandId)) continue;
    const file = files.find((row) => row.variant === options.prefer) ?? files.find((row) => row.variant === 'email') ?? files.find((row) => row.variant === 'original');
    if (!file) continue;
    const token = await tokenFor(client, id, file.variant);
    out[id] = { url: `${options.prefix ?? ''}/v1/public/assets/${token}`, width: file.width, height: file.height };
  }
  return out;
}

async function tokenFor(client: Pick<pg.PoolClient, 'query'>, assetId: string, variant: string): Promise<string> {
  const found = await client.query<{ token: string }>('SELECT token FROM content.public_assets WHERE asset_id = $1 AND variant = $2', [assetId, variant]);
  if (found.rows[0]) return found.rows[0].token;
  const token = `pa_${randomBytes(24).toString('base64url')}`;
  const made = await client.query<{ token: string }>(
    `INSERT INTO content.public_assets (asset_id, variant, token) VALUES ($1, $2, $3) ON CONFLICT (asset_id, variant) DO NOTHING RETURNING token`,
    [assetId, variant, token],
  );
  if (made.rows[0]) return made.rows[0].token;
  return (await client.query<{ token: string }>('SELECT token FROM content.public_assets WHERE asset_id = $1 AND variant = $2', [assetId, variant])).rows[0]!.token;
}

/** GET /v1/public/assets/<token>: the picture, cacheable by anyone (the token is the only key). */
@Controller('public/assets')
export class PublicAssetsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get(':token')
  @Public()
  async file(@Param('token') token: string, @Res() response: Response) {
    if (typeof token !== 'string' || !TOKEN.test(token)) throw ApiError.notFound();
    const found = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.asset_token', $1, true)`, [token]);
      return (await client.query<{ tenant_id: string; asset_id: string; variant: string }>('SELECT tenant_id, asset_id, variant FROM content.public_assets WHERE token = $1', [token])).rows[0] ?? null;
    });
    if (!found) throw ApiError.notFound();
    const file = await this.database.inTenant(found.tenant_id, async (client) => {
      const { rows } = await client.query<{ content_type: string; data: Buffer }>(
        `SELECT f.content_type, f.data FROM content.asset_files f JOIN content.assets a ON a.id = f.asset_id WHERE f.asset_id = $1 AND f.variant = $2 AND a.kind = 'image'`,
        [found.asset_id, found.variant],
      );
      return rows[0] ?? null;
    });
    if (!file || !RASTER.includes(file.content_type)) throw ApiError.notFound();
    response.setHeader('Content-Type', file.content_type);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.setHeader('Cache-Control', 'public, max-age=86400');
    response.send(file.data);
  }
}
