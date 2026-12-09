import { cache } from 'react';
import { serverGet } from '@/lib/request-context';

export type AuthenticatorStatus = { enrolled: boolean; verified: boolean };

/**
 * The platform admin's authenticator step for this request (null: not a platform admin). The
 * /platform layout shows the set-up or code form until this session passed it; the pages then
 * render nothing.
 */
export const platformAuthenticator = cache(() => serverGet<AuthenticatorStatus>('/v1/platform/authenticator'));

/** Whether this session may use the platform pages (it passed the authenticator app). */
export async function platformUnlocked(): Promise<boolean> {
  return (await platformAuthenticator())?.verified === true;
}
