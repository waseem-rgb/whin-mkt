# WHIN-MKT test site: runbook

The hosted **test** site runs on one DigitalOcean droplet (`whin-mkt`, Ubuntu 24.04, 2 vCPU, 4 GB) with Docker Compose. What it is and why it is set up this way: [PILOT_AND_ADMIN.md](PILOT_AND_ADMIN.md).

| Address | What |
|---|---|
| https://mkt.whinerp.com | the app |
| https://admin.mkt.whinerp.com | redirects to https://mkt.whinerp.com/platform |
| https://guide.mkt.whinerp.com | the testers' guide (static files) |
| https://mailbox.mkt.whinerp.com | the shared test mailbox (Mailpit), behind a password |

**Files in the repo**

- `deploy/api.Dockerfile`, `deploy/web.Dockerfile`: the images.
- `deploy/docker-compose.prod.yml`: PostgreSQL, Mailpit, API, web, Caddy. Only Caddy opens ports (80, 443).
- `deploy/Caddyfile`: the four sites and automatic HTTPS.
- `deploy/env.prod.template`: every setting, with placeholders.
- `deploy/scripts/`: `server-setup.sh`, `make-env.sh`, `deploy.sh` (from the Mac), `release.sh`, `dc.sh`, `create-admin.sh`, `backup.sh`.

**On the server**

- `/opt/whin-mkt/.env.prod`: the settings and secrets (mode 600, never in git).
- `/opt/whin-mkt/releases/<commit>`: the unpacked releases (the last 3 are kept).
- `/opt/whin-mkt/current`: the live release. `/opt/whin-mkt/previous`: the one before it.
- `/opt/whin-mkt/backups`: the nightly database backups (7 days kept).

**Shorthands used below**

- On the Mac, from the repository: `SSH="ssh -i ~/.ssh/whin_mkt_droplet -o IdentitiesOnly=yes root@64.227.178.131"`.
- On the server: `DC=/opt/whin-mkt/current/deploy/scripts/dc.sh`. It is `docker compose` with the right file and settings, for example `$DC ps`.

`deploy.sh` reads `WHIN_SSH_HOST` and `WHIN_SSH_KEY` if the address or the key change.

---

## 1. First-time setup

1. **Prepare the server.** This is done once; running it again is safe.
   ```
   scp -i ~/.ssh/whin_mkt_droplet -o IdentitiesOnly=yes deploy/scripts/server-setup.sh root@64.227.178.131:/root/
   $SSH 'bash /root/server-setup.sh'
   ```
   The script:
   - installs Docker, a 2 GB swapfile, the firewall (SSH, 80 and 443 only), automatic security updates, fail2ban and the nightly backup job;
   - turns off SSH password login.

   Keep your current session open, and check in a **new** terminal that `$SSH true` still works.
2. **Copy the code over without starting it:**
   ```
   deploy/scripts/deploy.sh --upload
   ```
   It prints the release folder, for example `/opt/whin-mkt/releases/<commit>`.
3. **Make the settings file.** Have these ready:
   - the owner's admin email(s);
   - the Resend API key;
   - a password for the test mailbox.

   Then run:
   ```
   $SSH -t 'bash /opt/whin-mkt/releases/<commit>/deploy/scripts/make-env.sh'
   ```
   It generates every secret and the database passwords. It asks for the three values above, hiding the secret ones as you type, and stores only a bcrypt hash of the mailbox password. Nothing secret is printed.

   The Let's Encrypt contact email is the first admin email. To use another one, set `ACME_EMAIL=… ` in front of the command.
4. **Deploy:** `deploy/scripts/deploy.sh` (see section 2).
5. **Create the platform admin** (section 7). Then sign in at https://mkt.whinerp.com and open `/platform` to set up the authenticator app.
6. **Resend domain** (section 11): identity emails (sign-up codes and the rest) only work once the domain is verified.

## 2. Deploy a new version

From the Mac, on the commit you want (only **committed** work is sent, never `.env`):

```
deploy/scripts/deploy.sh
```

It does these steps:

1. Packages `git archive HEAD` and copies it to `/opt/whin-mkt/releases/<commit>`.
2. On the server, builds the images (a few minutes) and starts PostgreSQL, Mailpit and Redis (the cache).
3. Runs the migrations once, in a one-off API container, before any API or worker of the new release starts.
4. Switches `current` to the new release, then starts everything (the `api` service for web requests and
   the `worker` service for background work) and waits until every container is healthy.
5. Waits (up to 3 minutes) until the worker's loops have a recent heartbeat (`/health/worker` answers 200).
   If they do not, the deploy stops with the worker's log and tells you to roll back.
6. Prints the status (containers, API health, worker health) and removes releases older than the last 3.

More workers (each loop still runs on one worker at a time; queued jobs are shared out):
`WHIN_WORKERS=2 deploy/scripts/deploy.sh`, or on the server `$DC up -d --scale worker=2`.

If a step fails, the old containers keep running until step 4. After step 4, use `--rollback`.

To check without changing anything: `deploy/scripts/deploy.sh --status`.

## 3. Roll back

```
deploy/scripts/deploy.sh --rollback
```

This makes the previous release live again, using the images that were kept: the API and the
worker both go back. A release from before M19-05 has no worker service (its API ran the loops
itself); rolling back to it removes the worker container and skips the worker check.

**Database migrations are not undone.** They only ever add tables and columns, so the older code still runs. Running `--rollback` a second time goes forward again.

**Rolling back to a release from before M19 (event log).** The M19 database triggers keep copying
contact timeline, contact, pipeline and provider events into `eventlog.events`, but the older code
has no `eventlog.retention` loop (no purge after 730 days) and its erasure does not blank a person's
events there. Keep such a rollback short. While it lasts, purge once a day:

```
$DC exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT eventlog.purge_old(jsonb_build_object('"'"'IN'"'"', 730, '"'"'AE'"'"', 730))"'
```

and, before going forward again (or at the end of each day), blank the events of people erased in
the meantime:

```
$DC exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "UPDATE eventlog.events e SET properties = '"'"'{\"erased\": true}'"'"'::jsonb, consent = '"'"'{}'"'"'::jsonb FROM contacts.contacts c WHERE c.id = e.contact_id AND c.erased_at IS NOT NULL AND e.properties <> '"'"'{\"erased\": true}'"'"'::jsonb"'
```

(730 days is the `eventRetentionDays` of the India and UAE country packs; check them if they changed.)
Going forward again (`--rollback` a second time) restarts the retention loop and erasure; nothing else
is needed.

## 4. Logs

```
$SSH
$DC logs -f --tail 200 api        # or worker, web, caddy, postgres, mailpit, redis
$DC logs --since 1h web
```

Docker keeps 3 × 10 MB of logs per container.

## 5. Restart and status

```
$DC ps                       # every container with its health
$DC restart api worker web   # restart the app (no new settings read)
$DC up -d                    # re-create containers whose settings changed (after editing .env.prod)
$DC up -d --force-recreate caddy
bash /opt/whin-mkt/current/deploy/scripts/release.sh status
```

After you edit `/opt/whin-mkt/.env.prod` by hand, use `$DC up -d --force-recreate api worker web`. A plain `restart` does not read the new values.

### Events arrive late: a long open transaction (M19-03)

Event delivery (`eventlog.deliver`) hands out only events whose transaction finished before the
oldest transaction still open in the database began. One write transaction left open anywhere (a
stuck request, a long import, a `psql` session with `BEGIN` and no `COMMIT`) therefore holds back the
events of **every** company until it ends; nothing is lost, they arrive late. Platform admin ›
Background work shows **Oldest open database change**; more than a minute is a warning. To find it:

```
$DC exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT pid, usename, application_name, state, now() - xact_start AS open_for, left(query, 80) AS query FROM pg_stat_activity WHERE backend_xid IS NOT NULL ORDER BY xact_start"'
```

If it is a stuck session, end it with `SELECT pg_terminate_backend(<pid>)` (its change is undone);
event delivery catches up within seconds.

## 6. Change the test-mailbox password

```
$SSH -t 'bash /opt/whin-mkt/current/deploy/scripts/make-env.sh --set-mailbox-password'
$SSH '/opt/whin-mkt/current/deploy/scripts/dc.sh up -d --force-recreate caddy'
```

Then tell the testers the new password. The user name is `tester` (`MAILBOX_USER` in `.env.prod`).

## 7. Create the platform admin (or reset them)

The email must be in `PLATFORM_ADMIN_EMAILS` in `.env.prod`.

```
$SSH -t '/opt/whin-mkt/current/deploy/scripts/create-admin.sh owner@example.com --name "Site owner"'
```

The password is typed twice and hidden.

Other uses:
- `--reset-password` gives the admin a new password and signs out every session. It is also how to recover when the authenticator is lost.
- `--reset-authenticator` forgets the authenticator app. It is set up again at the next `/platform` visit.

To add another admin:
1. Add the email to `PLATFORM_ADMIN_EMAILS`.
2. Run `$DC up -d --force-recreate api web`.
3. Run the command above for the new email.

## 8. Rotate the Resend key

1. In Resend, create the new key.
2. Run:
   ```
   $SSH -t 'bash /opt/whin-mkt/current/deploy/scripts/make-env.sh --set-resend-key'
   $SSH '/opt/whin-mkt/current/deploy/scripts/dc.sh up -d --force-recreate api'
   ```
3. Check that a sign-up code arrives.
4. Delete the old key in Resend.

## 9. Backup and restore

- **Automatic:** every night at 02:30 UTC, `backup.sh` writes `/opt/whin-mkt/backups/whinmkt-<date>.dump`. Backups older than 7 days are deleted. The log is in `/var/log/whin-mkt-backup.log`.
- **By hand:** `$SSH /opt/whin-mkt/current/deploy/scripts/backup.sh`
- **Copy one to the Mac:** `scp -i ~/.ssh/whin_mkt_droplet -o IdentitiesOnly=yes root@64.227.178.131:/opt/whin-mkt/backups/<file>.dump .`
- **Restore.** This replaces the current data.
  ```
  $DC stop web api
  $DC exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < /opt/whin-mkt/backups/<file>.dump
  bash /opt/whin-mkt/current/deploy/scripts/release.sh activate "$(basename "$(readlink /opt/whin-mkt/current)")"
  ```
  The last line runs the migrations again and starts everything. `$DC up -d` also works if nothing is missing.

The droplet's own DigitalOcean backups (if switched on) are a second copy of the whole machine.

## 10. Reset the test site

- **From the app (preferred):** go to Platform admin → Reset test site (`POST /v1/platform/reset`). It removes every company and person except the platform admins, and keeps the platform settings and audit log.
- **Full wipe** (everything, including the admins):
  ```
  $DC stop web api
  $DC exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
  bash /opt/whin-mkt/current/deploy/scripts/release.sh activate "$(basename "$(readlink /opt/whin-mkt/current)")"
  ```
  Then create the admin again (section 7).
- **Empty the test mailbox:** use "Delete all" in the Mailpit page. Or run `$DC stop mailpit && docker volume rm whinmkt-prod_mailpit-data && $DC up -d mailpit`.

Mailpit keeps at most 5,000 messages, and nothing older than 30 days.

## 11. Resend domain (identity emails to real inboxes)

The owner does this once:

1. In Resend, go to **Domains**, choose **Add domain**, and enter `mkt.whinerp.com` (the sender is `noreply@whinerp.com`).
2. Resend shows DNS records: an MX and a TXT (SPF) record for a `send` subdomain, a TXT (DKIM) record `resend._domainkey`, and an optional DMARC record.
3. At **Hostinger**, go to Domains → whinerp.com → DNS / Nameservers → DNS records, and add each record **exactly** as Resend shows it:
   - type, name and value;
   - drop the trailing `.whinerp.com` from the name if Hostinger adds the domain itself;
   - keep the TTL at its default.
4. Back in Resend, choose **Verify DNS records**. This may take from a few minutes to a few hours.
5. Create an API key with **Sending access** for that domain, and put it on the server (section 8, or `make-env.sh` the first time).

Until the domain is verified, sign-up and sign-in codes are not delivered. The API logs Resend's refusal, never the key.

## 12. Good to know

- **AI is off** (`AI_PROVIDER=off`), because the API refuses `fake` in production. To switch it on:
  1. Set `AI_PROVIDER=cerebras` (or `anthropic`) and its key in `.env.prod`.
  2. Run `$DC up -d --force-recreate api web`.
- **Ports.** Docker opens only 80 and 443 (Caddy). PostgreSQL, the API and Mailpit have no port outside the server's private Docker network.
- **The visitor's address.** Caddy does not trust a visitor's own `X-Forwarded-For`; it sends the address it saw. The web app passes the rightmost entry on to the API with `INTERNAL_PROXY_SECRET` (`TRUST_PROXY_CLIENT_IP=on`).
- **Certificates.** Caddy gets and renews the certificates (Let's Encrypt) and keeps them in the `caddy-data` volume. They need the DNS A records and ports 80 and 443 open.
- **Memory.** These are the limits for the 4 GB machine; the 2 GB swapfile absorbs peaks.

  | Container | Memory limit |
  |---|---|
  | PostgreSQL | 1 GB |
  | API (with Chromium for PDFs) | 1.2 GB |
  | Web | 768 MB |
  | Mailpit | 256 MB |
  | Caddy | 256 MB |
