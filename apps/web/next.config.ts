import { existsSync } from 'node:fs';
import type { NextConfig } from 'next';

// Local development reads settings from the repository's .env file.
const rootEnvFile = new URL('../../.env', import.meta.url);
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const nextConfig: NextConfig = {
  // No generated AGENTS.md: the repo's CLAUDE.md is the one set of instructions (as in Finance).
  agentRules: false,
  // The WHINERP component library ships as TypeScript source (packages/whin-ui).
  transpilePackages: ['@whinora/whin-ui'],
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }],
      },
      // Every page but the short links (M11-03: /l/<code> sends no referrer at all; the route sets
      // Referrer-Policy: no-referrer itself, and this one would override it).
      { source: '/((?!l/).*)', headers: [{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }] },
      // Every page but the public forms (M08-01: /f/<key> is framed by the brand's own site;
      // the Content-Security-Policy's frame-ancestors says the same) and the pop-up frames (M08-03:
      // /t/popup/... is framed by any of the brand's sites) and the hosted survey page (M16-02:
      // /s/<16-character public key>; a personal invite page /s/<token> keeps the header).
      { source: '/((?!f/|t/popup/|s/[a-z0-9]{16}$).*)', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] },
      { source: '/f/confirm/:path*', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] },
    ];
  },
};

export default nextConfig;
