#!/usr/bin/env bash
# Run ONCE on the droplet as root (safe to run again): prepares Ubuntu 24.04 for WHIN-MKT.
#   scp -i ~/.ssh/whin_mkt_droplet -o IdentitiesOnly=yes deploy/scripts/server-setup.sh root@<ip>:/root/
#   ssh ... root@<ip> 'bash /root/server-setup.sh'
# - apt update/upgrade; Docker Engine + compose plugin from Docker's own apt repository
# - a 2 GB swapfile; ufw (OpenSSH, 80, 443 only); unattended-upgrades; fail2ban for ssh
# - /opt/whin-mkt (releases, backups) and the nightly backup cron job
# - SSH: password login off, key login kept. Skipped when root has no authorized key, and the new
#   setting is checked with `sshd -t` before ssh is reloaded (the current session stays open).
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
. /etc/os-release
[[ "${ID:-}" == ubuntu ]] || { echo "This script is for Ubuntu (found ${ID:-unknown})." >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
APT_OPTS=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
WHIN_ROOT=/opt/whin-mkt

step() { printf '\n== %s\n' "$*"; }

step "System packages"
apt-get update
apt-get "${APT_OPTS[@]}" upgrade
apt-get "${APT_OPTS[@]}" install ca-certificates curl gnupg ufw fail2ban python3-systemd \
  unattended-upgrades openssl cron

step "Docker Engine (official repository)"
install -m 0755 -d /etc/apt/keyrings
if [[ ! -s /etc/apt/keyrings/docker.asc ]]; then
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
fi
arch="$(dpkg --print-architecture)"
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${UBUNTU_CODENAME:-$VERSION_CODENAME} stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get "${APT_OPTS[@]}" install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker compose version

step "Swap (2 GB)"
if ! grep -qx /swapfile < <(swapon --show=NAME --noheadings); then
  if [[ ! -f /swapfile ]]; then
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
fi
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/90-whin-mkt-swap.conf
sysctl -q -p /etc/sysctl.d/90-whin-mkt-swap.conf

step "Firewall (ufw): OpenSSH, 80, 443"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
ufw status verbose

step "Automatic security updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
CONF
systemctl enable --now unattended-upgrades

step "fail2ban (ssh)"
cat > /etc/fail2ban/jail.d/whin-mkt-sshd.local <<'CONF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
CONF
systemctl enable fail2ban
systemctl restart fail2ban

step "Folders"
install -d -m 0755 "$WHIN_ROOT" "$WHIN_ROOT/releases"
install -d -m 0700 "$WHIN_ROOT/backups"

step "Nightly database backup (02:30 UTC)"
cat > /etc/cron.d/whin-mkt-backup <<CONF
# WHIN-MKT: nightly pg_dump into $WHIN_ROOT/backups, 7 days kept (deploy/scripts/backup.sh).
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 2 * * * root [ -x $WHIN_ROOT/current/deploy/scripts/backup.sh ] && $WHIN_ROOT/current/deploy/scripts/backup.sh >> /var/log/whin-mkt-backup.log 2>&1
CONF
chmod 644 /etc/cron.d/whin-mkt-backup

step "SSH: key login only"
HARDEN=/etc/ssh/sshd_config.d/00-whin-mkt-hardening.conf
if [[ ! -s /root/.ssh/authorized_keys ]] || ! grep -qE '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys; then
  echo "WARNING: /root/.ssh/authorized_keys has no key: password login left as it is (would lock you out)."
else
  # sshd uses the FIRST value it reads, so 00- wins over cloud-init's 50-cloud-init.conf.
  cat > "$HARDEN.new" <<'CONF'
# WHIN-MKT (server-setup.sh): keys only.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
CONF
  previous=""
  [[ -f "$HARDEN" ]] && previous="$(cat "$HARDEN")"
  mv "$HARDEN.new" "$HARDEN"
  if sshd -t; then
    systemctl reload ssh || systemctl reload sshd
    sshd -T 2>/dev/null | grep -E '^(passwordauthentication|pubkeyauthentication|permitrootlogin) '
    echo "SSH reloaded. Before closing this session, check that a NEW key login works."
  else
    echo "ERROR: sshd -t refused the new setting; putting the old one back, ssh not reloaded." >&2
    if [[ -n "$previous" ]]; then printf '%s\n' "$previous" > "$HARDEN"; else rm -f "$HARDEN"; fi
    exit 1
  fi
fi

step "Done"
echo "Next: copy the release with deploy/scripts/deploy.sh from the Mac (see docs/deploy/RUNBOOK.md)."
