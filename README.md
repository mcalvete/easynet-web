# Easynet Web

A modern, local web interface for monitoring an Ecoforest heat pump through
EasyNet, with guarded editing for supported equipment settings.

Use it to:

- view current power, COP, temperatures, pressures, demands, and alarms;
- record demand activity together with electrical power once per minute;
- capture native daily energy counters around midnight for exact daily totals;
- keep history beyond EasyNet's short retention period;
- view daily, monthly, and annual energy charts;
- limit date, month, and year selectors to ranges that contain data;
- refresh the active screen by pull-to-refresh or by tapping the Easynet logo;
- change supported settings, reset alarms, and synchronize the pump clock;
- use the interface from a phone with a responsive PWA;
- choose among seven languages and Celsius/Fahrenheit.

## Screenshots

<table>
  <tr>
    <td align="center" width="20%">
      <img src="docs/screenshots/status.png" alt="Easynet Web current status screen">
      <br>
      <strong>Current status</strong>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/history.png" alt="Easynet Web history screen">
      <br>
      <strong>Energy history</strong>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/menu.png" alt="Easynet Web navigation menu">
      <br>
      <strong>Unified navigation</strong>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/settings.png" alt="Easynet Web settings screen">
      <br>
      <strong>Safe settings editing</strong>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/scheduling.png" alt="Easynet Web scheduling screen">
      <br>
      <strong>Scheduling</strong>
    </td>
  </tr>
</table>

> **Enjoying the project? Buy me a coffee!**
> You can support its development with a voluntary donation on Ko-fi.

[![Support this project on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/mcalve)

## Access and safe editing

The main screens monitor EasyNet, but the application is not read-only. The
Settings area supports an explicitly enabled editing mode for whitelisted
values. Before writing, the user reviews old and new values and confirms the
change. Writes are serialized with reads, verified by reading EasyNet back,
and recorded in an audit table.

Supported operations include application preferences, system mode, heating,
DHW, cooling, pool, schedules, alarm reset, and clock synchronization. Cooling
and pool controls are shown as unavailable when EasyNet reports that the
feature is not present in the installation.

Do not expose EasyNet itself or this application directly to the Internet. The
recommended remote-access model is a private VPN such as WireGuard. The local
path remains direct for clients on the trusted network.

The application backend has no separate login. Anyone who can reach it can view
data and enter the guarded editing flow, so protect the Caddy endpoint with the
optional [password protection](deploy/README.md#password-protection-optional)
when the trusted network or VPN is shared.

## Requirements

- An Ecoforest heat pump with a working EasyNet web interface.
- A Linux machine that can reach EasyNet on the local network.
- A Raspberry Pi 4 or equivalent is recommended.
- Python 3.12 or later.
- Node.js 22 LTS or later.
- Caddy and `systemd`.
- Basic terminal/SSH access.

The reference deployment uses:

```text
Code:          /opt/easynet-web
Configuration: /etc/easynet-web.env
Database:      /var/lib/easynet-web/easynet.db
Backups:       /var/lib/easynet-web/backups
```

## Quick install on Raspberry Pi/Linux

The following steps use the reference paths above. Replace placeholders with
your own values.

### 1. Create the service account and directories

```bash
sudo useradd --system --home /var/lib/easynet-web --shell /usr/sbin/nologin easynet
sudo install -d -o easynet -g easynet -m 755 /opt/easynet-web
sudo install -d -o easynet -g easynet -m 750 \
  /var/lib/easynet-web /var/lib/easynet-web/backups /var/log/easynet-web
```

### 2. Copy the project

Clone or copy the repository to `/opt/easynet-web`:

```bash
sudo git clone https://github.com/mcalvete/easynet-web.git /opt/easynet-web
sudo chown -R easynet:easynet /opt/easynet-web
sudo chmod 755 /opt/easynet-web
```

Do not copy local `.env`, `.venv`, database, logs, or `node_modules` files.

### 3. Install backend and build frontend

```bash
sudo -u easynet python3 -m venv /opt/easynet-web/.venv
sudo -u easynet /opt/easynet-web/.venv/bin/pip install \
  -e /opt/easynet-web -c /opt/easynet-web/constraints.txt

sudo -u easynet bash -c \
  'cd /opt/easynet-web/frontend && npm ci && npm run build'
```

### 4. Configure EasyNet

Create the production configuration:

```bash
sudo install -m 600 -o easynet -g easynet \
  /opt/easynet-web/.env.example /etc/easynet-web.env
sudo editor /etc/easynet-web.env
```

Set at least these values:

```dotenv
EASYNET_HOST=https://YOUR_EASYNET_IP
EASYNET_HTTPS_ADDRESS=YOUR_RASPBERRY_IP
DATABASE_PATH=/var/lib/easynet-web/easynet.db
API_HOST=127.0.0.1
API_PORT=8000
COLLECT_INTERVAL_SECONDS=60
ROLLOVER_INTERVAL_SECONDS=10
HISTORY_INTERVAL_SECONDS=300
EASYNET_VERIFY_TLS=false
```

- `EASYNET_HOST`: the EasyNet URL, with an IP or host name. It applies unless
  another private IP is saved in the application settings.
- `EASYNET_HTTPS_ADDRESS`: the Raspberry Pi/private IP that clients will open.
- `COLLECT_INTERVAL_SECONDS`: normal state and demand capture interval.
- `ROLLOVER_INTERVAL_SECONDS`: faster native energy-counter capture between
  23:55 and 00:05.
- `HISTORY_INTERVAL_SECONDS`: interval for importing EasyNet CSV history and
  annual/monthly energy counters.

Most EasyNet installations accept unauthenticated local reads. If yours
requires authentication, also configure `EASYNET_USERNAME` and
`EASYNET_PASSWORD`.

EasyNet commonly uses a self-signed certificate. Keep:

```dotenv
EASYNET_VERIFY_TLS=false
```

### 5. Install the API service and backup timer

```bash
sudo install -m 644 \
  /opt/easynet-web/deploy/systemd/easynet-web.service \
  /etc/systemd/system/easynet-web.service
sudo install -m 644 \
  /opt/easynet-web/deploy/systemd/easynet-backup.service \
  /etc/systemd/system/easynet-backup.service
sudo install -m 644 \
  /opt/easynet-web/deploy/systemd/easynet-backup.timer \
  /etc/systemd/system/easynet-backup.timer
sudo install -m 755 -o root -g root \
  /opt/easynet-web/deploy/backup-easynet.sh \
  /usr/local/libexec/easynet-backup

sudo systemctl daemon-reload
sudo systemctl enable --now easynet-web
sudo systemctl enable --now easynet-backup.timer
```

### 6. Install Caddy

For final HTTPS access by private IP:

```bash
sudo install -d -m 755 /etc/systemd/system/caddy.service.d
sudo install -m 644 \
  /opt/easynet-web/deploy/systemd/caddy-easynet.conf \
  /etc/systemd/system/caddy.service.d/easynet.conf
sudo install -m 644 /opt/easynet-web/deploy/Caddyfile /etc/caddy/Caddyfile

sudo systemctl daemon-reload
sudo env EASYNET_HTTPS_ADDRESS=YOUR_RASPBERRY_IP \
  caddy validate --config /etc/caddy/Caddyfile
sudo systemctl restart caddy
```

Alternatively, for temporary HTTP setup on port 8080:

```bash
sudo install -m 644 /opt/easynet-web/deploy/Caddyfile.http /etc/caddy/Caddyfile
sudo systemctl restart caddy
```

HTTPS is recommended. HTTP is useful only during initial setup on a trusted
network.

## Open the application

- HTTPS: `https://YOUR_RASPBERRY_IP`
- Temporary HTTP: `http://YOUR_RASPBERRY_IP:8080`

If the browser warns about the HTTPS certificate, install Caddy's local root CA
on that client:

```text
/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt
```

- macOS: import `root.crt` into Keychain Access and trust it for SSL.
- iPhone/iPad: install the profile, then enable full trust in
  `Settings > General > About > Certificate Trust Settings`.

This lets the browser use HTTPS by private IP and install the app as a PWA.

## Verify the installation

```bash
sudo systemctl status easynet-web
sudo systemctl status caddy
sudo systemctl status easynet-backup.timer
curl --fail http://127.0.0.1:8000/api/health
journalctl -u easynet-web -n 100 --no-pager
```

For HTTPS verification with Caddy's local CA:

```bash
sudo curl \
  --cacert /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt \
  --fail https://YOUR_RASPBERRY_IP/api/health
```

## Features

- Current status, demands, power, COP, pressures, temperatures, and alarms.
- Separate Temperature tab with current sensors and historical charts.
- Daily consumption/production, monthly charts, and annual summaries.
- Long-term history beyond EasyNet's approximately three-month retention.
- Data-quality handling for gaps and daylight-saving transitions.
- Daily demand/power history for ACS, heating, cooling, pool, and configured
  heating/cooling groups.
- Exact native daily energy totals when the Raspberry captures EasyNet's
  midnight rollover.
- Monthly reconciliation against EasyNet's native counters for older days;
  the current day uses the native daily counters.
- Date/month selectors restricted to available ranges and a year dropdown.
- English, Spanish, German, French, Italian, Dutch, and Polish.
- Celsius/Fahrenheit.
- Responsive mobile/desktop interface and PWA.
- Pull-to-refresh without leaving the current screen.
- Consistent daily SQLite backups with encrypted-copy retention.

## Energy accuracy

EasyNet exposes different data sources, and the interface keeps that
distinction:

- The **current-day counter** comes from EasyNet's daily energy block.
- The **monthly/yearly totals** come from EasyNet's native accumulated blocks.
- The minute-level demand/power graph comes from direct state readings.
- Older daily bars are estimates integrated from EasyNet's 5-minute CSV
  history. They preserve the daily shape but are reconciled so their sum matches
  the official monthly counter.
- From the first successfully captured midnight rollover onward, closed days
  are marked exact and retain EasyNet's native daily totals instead of CSV
  estimates.

Consequently, historical individual-day values can remain estimated, while
monthly totals are aligned with EasyNet. A current-day total is not permanently
exact until the midnight rollover has been captured.

## Backups

The timer stores local backups in `/var/lib/easynet-web/backups` and retains 14
days. Encrypted files such as `*.sqlite3.enc` in the same directory are subject
to the same retention. Configure any off-site upload separately.

Create one manually:

```bash
sudo systemctl start easynet-backup.service
```

Do not copy the active database directly. The backup service uses SQLite's
online backup API to produce a consistent file while the application is
running.

## HTTPS by local hostname

If your network provides local DNS, set `EASYNET_HTTPS_ADDRESS` to that hostname
instead of the Raspberry IP, then use the same Caddyfile.

Names ending in `.local` use mDNS and often do not resolve through a routed VPN.
For cross-network access, prefer ordinary local DNS or the private IP.

## Troubleshooting

### No data appears

- Check `journalctl -u easynet-web`.
- Verify that `EASYNET_HOST` opens from the Raspberry.
- Recheck optional EasyNet credentials.
- Confirm EasyNet has not changed its protocol after a firmware update.

### HTTPS certificate warning

- Confirm the Caddy root CA is trusted on that device.
- Confirm `EASYNET_HTTPS_ADDRESS` matches the URL used in the browser.
- Do not accept an unrelated certificate.

### The page works on HTTP but not HTTPS

- Check `systemctl status caddy`.
- Run `caddy validate --config /etc/caddy/Caddyfile`.
- Check that ports 80 and 443 are reachable on the trusted LAN.

## Project structure and technical notes

```text
backend/     FastAPI, EasyNet protocol, collector, importer, SQLite
frontend/    React/TypeScript PWA and charts
deploy/      systemd units, Caddy files, backup script
fixtures/    sanitized test data
```

For the complete generic deployment reference, see
[deploy/README.md](deploy/README.md).

## Development

Backend checks:

```bash
python3 -m venv .venv
.venv/bin/pip install -e . pytest pytest-asyncio ruff -c constraints.txt
.venv/bin/pytest
.venv/bin/ruff check backend
```

Frontend checks:

```bash
cd frontend
npm ci
npm test
npm run build
```

## Compatibility

The protocol has been verified with one Ecoforest ecoGEO installation running
EasyNet 2024 firmware. Other models and firmware versions may expose different
blocks or units. Unsupported responses are reported rather than silently
converted to valid-looking values.

## Safety and disclaimer

This is an unofficial project and is not affiliated with or supported by
Ecoforest. Writes are limited to the supported whitelist and require explicit
confirmation, but changing machine operation can affect comfort and safety.
Use at your own risk and consult your installer for machine alarms or
unexpected operation.

Ecoforest and ecoGEO are trademarks of their respective owners.

## License

Released under the [MIT License](LICENSE).

## Acknowledgements and support

Protocol research was informed by the
[Ecoforest integration for Home Assistant by bytestorm](https://github.com/bytestorm/ecoforest_ecogeo)
and [homebridge-ecoforest-ecogeo](https://github.com/mcalvete/homebridge-ecoforest-ecogeo).

**Keeping your home comfortable? Buy me a coffee!**

Donations are optional and appreciated:

[![Support this project on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/mcalve)
