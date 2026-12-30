#!/bin/sh
# Runs as PUID:PGID (Unraid's nobody:users by default), so files in /config belong to that user.
set -e
umask 077
if [ "$1" = demo ]; then
  # Invented people and films against a pretend Plex server. Nothing is saved.
  export PORT="${PORT:-8182}"
  exec su-exec node:node node /app/demo/run.ts
fi
if [ "$(id -u)" != 0 ]; then exec node /app/server/index.ts; fi
mkdir -p "$CONFIG_DIR"
# Only touch files that need it: the artwork cache can hold thousands.
find "$CONFIG_DIR" \( ! -user "$PUID" -o ! -group "$PGID" \) -exec chown "$PUID:$PGID" {} +
exec su-exec "$PUID:$PGID" node /app/server/index.ts
