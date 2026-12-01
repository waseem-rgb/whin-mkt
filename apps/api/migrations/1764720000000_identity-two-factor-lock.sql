-- Up Migration

-- M00-04 security review: the two-step add-on counts wrong codes per person (10 in a row lock
-- two-step sign-in for 15 minutes) in identity.two_factors, so every local user needs a row there.
-- Only emailed codes are used; the secret and backup codes are placeholders that are never read.
INSERT INTO identity.two_factors (secret, backup_codes, user_id)
SELECT 'otp-only', '', u.id
  FROM identity.users u
 WHERE u.auth_provider = 'local'
   AND NOT EXISTS (SELECT 1 FROM identity.two_factors t WHERE t.user_id = u.id);

CREATE UNIQUE INDEX two_factors_user_id_unique ON identity.two_factors (user_id);

-- Down Migration

DROP INDEX identity.two_factors_user_id_unique;
