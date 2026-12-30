<p align="center"><img src="docs/icon.png" width="96" alt=""></p>
<h1 align="center">8-Bitrate</h1>
<p align="center">A pixel-art watch monitor for Plex that can take over from Tautulli, history and all.</p>

![Home: an apartment block where every lit window is someone watching](docs/home.jpg)

Your server is an apartment block at night. When someone presses play, their window lights up and you see their critter watching TV. When Plex has to transcode, the chimney smokes. Everything below the street is the serious part: what is playing, in what quality, and everything that was ever played.

## What it does

- **Live activity.** Every stream with its codec, bitrate, transcode speed, player and address. Stop a stream with a message (needs Plex Pass).
- **Complete history.** Search, filter, sort, export to CSV. Resumed plays are grouped into one row.
- **Tautulli import.** Brings over all history with its original details, plus users, newsletters, notification agents, mail server and API key. Run it as often as you like: known rows are skipped.
- **Weekly newsletter.** New movies, episodes, albums and the week's favourites, with artwork, on the day and time you choose. There is a live preview and a test button. Each person gets their own copy, so addresses stay private.
- **Graphs.** By day, weekday, hour, month, platform, user, resolution and stream type, a heat map of the week and a calendar of the year. Every graph is also available as a table.
- **High scores.** Levels and 23 badges, awarded for your old history too.
- **Alerts** to Discord, Telegram, ntfy, Gotify, Pushover, Slack, email or a webhook, with conditions and your own wording.
- **Tautulli-compatible API.** Dashboards and request apps that read from Tautulli can read the common commands from here.
- Works on phones. Light on resources: one small container, one SQLite file.

| | |
|---|---|
| ![Graphs](docs/graphs.jpg) | ![High scores](docs/scores.jpg) |
| ![Newsletter editor with live preview](docs/newsletter.jpg) | ![A user's page](docs/user.jpg) |

## Try it without a Plex server

```sh
docker run --rm -p 8183:8182 ghcr.io/clucraft/8bitrate demo
```

Open http://localhost:8183 and log in with `demo` / `demodemo`. All people and films in it are invented.

## Install on Unraid

1. Open the Unraid terminal and fetch the template:

   ```sh
   wget -O /boot/config/plugins/dockerMan/templates-user/my-8bitrate.xml https://raw.githubusercontent.com/clucraft/8bitrate/main/unraid/8bitrate.xml
   ```

2. Go to **Docker → Add Container** and pick **8bitrate** in the template list.
3. Check that **Tautulli appdata** points to the folder that holds `tautulli.db`. It is mounted read-only.
4. Apply, then open the web interface.

## Install with Docker Compose

Use [docker-compose.yml](docker-compose.yml), set your time zone and the path to Tautulli's folder, then run `docker compose up -d` and open port 8182.

## Moving from Tautulli

1. Leave Tautulli running. The two do not get in each other's way.
2. Open 8-Bitrate, choose a login, and press **Use Tautulli's connection**. You can also sign in with Plex or enter an address and token.
3. Press **Import everything**.
4. Imported newsletters and alerts start switched off, so nobody gets things twice. Look them over under **Newsletter** and **Alerts**, send yourself a test, and turn them on.
5. Run both for a few days if you like. When you are ready, stop Tautulli and run **Settings → Import** once more. That adds whatever is missing.

If the folder is not mounted you can upload `tautulli.db` in the browser instead. In that case the Plex connection and API key are not included.

### What is different from Tautulli

- There is one login, for you. Plex users cannot sign in to see their own history.
- Eight notification agents instead of a few dozen. Tautulli agents without a counterpart are not imported.
- No synced-items page, no media info exporter (history exports to CSV), no alerts about Plex updates.
- It needs its own address or port. It cannot live in a subfolder such as `/8bitrate`.

## Settings

| Variable | Default | |
|---|---|---|
| `TZ` | container default | Time zone for graphs and the newsletter schedule. Unraid sets it for you. |
| `PUID`, `PGID` | `99`, `100` | Owner of the files in `/config` |
| `PORT` | `8182` | Port inside the container |
| `RESET_LOGIN` | | Set to `1` and restart if you forget your password. Remove it afterwards. |

Everything else is set in the app. `/config` holds the database, nightly backups and the artwork cache.

## Security and privacy

- Create the login right after installing. Until then, anyone who can reach the port can.
- `/config` contains your Plex token and mail password. Backups contain them too, so treat both as private.
- Put it behind HTTPS if you open it to the internet, and turn on **Settings → API → Behind a reverse proxy**.
- 8-Bitrate talks to your Plex server, to plex.tv (sign-in, users, and the location of remote addresses, which you can turn off), and to the mail and alert services you set up. There is no telemetry.

## Develop

Needs Node 24. The server is TypeScript that Node runs directly, so only the web interface has a build step.

```sh
npm install
npm run build
npm run demo      # everything against a pretend Plex server, on port 8183
npm test
npm run typecheck
```

`server/` is the back end, `web/` the interface (Preact), `shared/pixels.ts` the palette, font, icons and critters, and `demo/` the pretend Plex server that the tests use too.

## Credits

Fonts: [Departure Mono](https://departuremono.com) by Helena Zhang and [Jersey 15](https://fonts.google.com/specimen/Jersey+15) by Sarah Cadigan-Fried, both under the SIL Open Font License. All other artwork is drawn by the code in this repository.

Tautulli inspired what this app does. No Tautulli code is used. Not affiliated with Plex or Tautulli.

MIT licensed, see [LICENSE](LICENSE).
