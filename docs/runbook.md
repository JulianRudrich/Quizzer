# Runbook: Betrieb auf dem VPS

Produktiv laufen vier Dinge auf einem kleinen VPS (z. B. Hetzner CX22, Ubuntu 24.04):

| Dienst     | Aufgabe                                                                   |
| ---------- | ------------------------------------------------------------------------- |
| `app`      | Node-Server: API, Websockets, die gebaute Web-App und die Medien          |
| `postgres` | Datenbank, nur intern erreichbar                                          |
| `caddy`    | HTTPS mit automatischem Let's-Encrypt-Zertifikat, Reverse Proxy auf `app` |
| `coturn`   | kommt mit den Webcams (M11)                                               |

Alles steht in `docker-compose.yml`, konfiguriert über eine `.env` im selben Ordner.

## 1. Discord-Application anlegen

1. <https://discord.com/developers/applications> → **New Application**, Name z. B. „Dinopardy“.
2. **OAuth2**: Client ID kopieren, **Reset Secret** → Client Secret kopieren.
3. **OAuth2 → Redirects** beide Adressen eintragen:
   - `https://<DOMAIN>/api/auth/discord/callback`
   - `http://localhost:5173/api/auth/discord/callback` (lokale Entwicklung)
4. In Discord unter Einstellungen → Erweitert den **Entwicklermodus** einschalten. Dann
   Rechtsklick auf euren Server → **Server-ID kopieren** und Rechtsklick auf dich selbst →
   **Benutzer-ID kopieren** (für `ADMIN_DISCORD_IDS`).

Einen Bot braucht es nicht. Die App fragt nur die Scopes `identify` und `guilds.members.read`
ab und prüft beim Login, ob das Konto Mitglied eures Servers ist.

## 2. Server vorbereiten

1. VPS mit Ubuntu 24.04 und SSH-Key anlegen.
2. **Hetzner Cloud Firewall** (Docker umgeht `ufw`!): eingehend nur 22/tcp, 80/tcp,
   443/tcp und 443/udp erlauben.
3. DNS: A-Record (und ggf. AAAA) von `<DOMAIN>` auf die Server-IP.
4. Docker installieren und automatische Sicherheitsupdates aktivieren:

```bash
curl -fsSL https://get.docker.com | sh
```

```bash
apt-get install -y unattended-upgrades && dpkg-reconfigure -plow unattended-upgrades
```

## 3. App installieren

```bash
git clone https://github.com/JulianRudrich/Quizzer.git /opt/quizzer
```

Ist das Repository privat, braucht der Server Lesezugriff, am einfachsten über einen
[Deploy Key](https://docs.github.com/de/authentication/connecting-to-github-with-ssh/managing-deploy-keys)
und die SSH-Adresse `git@github.com:JulianRudrich/Quizzer.git`.

```bash
cd /opt/quizzer && cp .env.example .env && chmod 600 .env
```

In `.env` setzen:

| Variable                                                         | Wert                                                                        |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `NODE_ENV`                                                       | `production`                                                                |
| `PUBLIC_URL`                                                     | `https://<DOMAIN>`                                                          |
| `DOMAIN`                                                         | `<DOMAIN>`                                                                  |
| `POSTGRES_PASSWORD`                                              | langes Zufallspasswort, z. B. `openssl rand -base64 32`                     |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_GUILD_ID` | aus Schritt 1                                                               |
| `ADMIN_DISCORD_IDS`                                              | deine Discord-ID                                                            |
| `DEV_LOGIN`                                                      | leer lassen oder `false` (in Produktion verweigert die App sonst den Start) |
| `MEDIA_SIGNING_SECRET`                                           | Pflicht, mindestens 32 Zeichen: `openssl rand -base64 48`                   |
| `MEDIA_QUOTA_MB`                                                 | optional: Speicherplatz pro Person in MB (Standard 3072)                    |

`DATABASE_URL` setzt `docker-compose.yml` selbst. Hochgeladene Dateien liegen im Volume
`media` (`/data/media` im Container). Wird `MEDIA_SIGNING_SECRET` geändert, werden alle
ausgegebenen Medien-Links ungültig; offene Seiten laden sie beim nächsten Neuladen neu.

Starten (baut das Image beim ersten Mal auf dem Server, das dauert einige Minuten):

```bash
docker compose up -d --build
```

```bash
docker compose logs -f app
```

Danach `https://<DOMAIN>` öffnen und mit Discord anmelden. Die Datenbank-Migrationen laufen
automatisch beim Start der App.

## 4. Updates

```bash
cd /opt/quizzer && git pull && docker compose up -d --build
```

Laufende Spiele überstehen einen Neustart (ab M4 wird der Spielstand in der Datenbank
gesichert). Updates trotzdem nicht mitten im Spieleabend einspielen.

## 5. Backups

`docker/backup.sh` sichert nachts einen `pg_dump` und das Medien-Volume mit
[restic](https://restic.net), z. B. auf eine Hetzner Storage Box. Aufbewahrung: 7 tägliche,
4 wöchentliche und 6 monatliche Stände; sonntags wird ein Teil der Daten geprüft.

Einrichten:

```bash
apt-get install -y restic
```

```bash
openssl rand -base64 32 > /root/.restic-password && chmod 600 /root/.restic-password
```

`/etc/quizzer-backup.env` anlegen (Rechte 600):

```bash
RESTIC_REPOSITORY=sftp:u123456@u123456.your-storagebox.de:quizzer
RESTIC_PASSWORD_FILE=/root/.restic-password
```

```bash
set -a && . /etc/quizzer-backup.env && set +a && restic init
```

```bash
(crontab -l 2>/dev/null; echo '15 3 * * * /opt/quizzer/docker/backup.sh >> /var/log/quizzer-backup.log 2>&1') | crontab -
```

Das restic-Passwort zusätzlich außerhalb des Servers aufbewahren (Passwortmanager), sonst ist
das Backup im Ernstfall wertlos.

### Wiederherstellen

```bash
cd /opt/quizzer && set -a && . /etc/quizzer-backup.env && set +a
```

```bash
restic restore latest --tag quizzer --target /tmp/restore
```

```bash
docker compose stop app
```

```bash
docker compose exec -T postgres pg_restore -U quizzer -d quizzer --clean --if-exists < /tmp/restore/var/backups/quizzer/quizzer.dump
```

```bash
rsync -a /tmp/restore/var/lib/docker/volumes/quizzer_media/_data/ "$(docker volume inspect --format '{{ .Mountpoint }}' quizzer_media)/"
```

```bash
docker compose start app
```

Die Wiederherstellung einmal nach der Einrichtung durchspielen (Restore-Probe), z. B. auf
einem zweiten, kurzlebigen VPS.

## 6. Verwaltung

Datenbank-Konsole:

```bash
docker compose exec postgres psql -U quizzer -d quizzer
```

Alle Sitzungen eines Nutzers beenden (z. B. wenn jemand den Discord-Server verlassen hat; die
Mitgliedschaft wird nur beim Login geprüft):

```sql
DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE display_name = 'Name');
```

## 7. Fehlersuche

| Symptom                                                | Ursache und Lösung                                                                                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| „Kein Zugang“ nach dem Login                           | Das Discord-Konto ist nicht Mitglied des Servers aus `DISCORD_GUILD_ID`.                                                                                                        |
| „Die Anmeldung hat nicht geklappt“                     | Meist stimmt die Redirect-URI im Developer Portal nicht exakt mit `PUBLIC_URL` überein, oder das Client Secret ist falsch. `docker compose logs app` zeigt die Discord-Antwort. |
| App startet nicht, „Invalid environment configuration“ | Die Meldung nennt die fehlerhafte Variable in `.env`.                                                                                                                           |
| Kein Zertifikat                                        | DNS zeigt noch nicht auf den Server, oder Port 80/443 ist in der Firewall zu. `docker compose logs caddy`.                                                                      |
| Login klappt, aber man ist sofort wieder abgemeldet    | `PUBLIC_URL` muss `https://` sein und exakt der aufgerufenen Adresse entsprechen.                                                                                               |
