#!/bin/sh
# Proves that an image works: fresh start, login, file ownership, clean stop, data kept, and a full Tautulli import.
set -eu
image=$1 dir=$(mktemp -d) h='X-Requested-With: 8bitrate' j='Content-Type: application/json'
fail() { echo "FAILED: $1"; docker logs smoke 2>&1 | tail -40 || true; docker logs smoke-demo 2>&1 | tail -40 || true; exit 1; }
wait_for() { i=0; until curl -fsS "$1" >/dev/null 2>&1; do i=$((i + 1)); [ $i -lt 60 ] || fail "$1 did not answer"; sleep 0.5; done; }
trap 'docker rm -f smoke smoke-demo >/dev/null 2>&1 || true' EXIT

mkdir "$dir/config" "$dir/tautulli"
docker run -d --name smoke -p 18182:8182 -e TZ=America/New_York -v "$dir/config:/config" -v "$dir/tautulli:/tautulli:ro" "$image" >/dev/null
wait_for http://localhost:18182/healthz
curl -fsS http://localhost:18182/ | grep -q '<title>8-Bitrate' || fail 'no web page'
curl -fsS http://localhost:18182/icon-192.png | head -c 4 | grep -q PNG || fail 'no icon'
[ "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:18182/api/history)" = 401 ] || fail 'history is readable without a login'
curl -fsS -c "$dir/jar" -H "$h" -H "$j" -d '{"user":"smoke","password":"smoke-test-only"}' http://localhost:18182/api/setup >/dev/null || fail 'could not create a login'
curl -fsS -b "$dir/jar" http://localhost:18182/api/history | grep -q '"total":0' || fail 'history after login'
docker exec smoke date +%Z | grep -Eq 'E[SD]T' || fail 'time zone'
[ "$(docker exec smoke stat -c %u:%g /config/8bitrate.db)" = 99:100 ] || fail 'owner of the database'
[ "$(docker exec smoke sh -c 'grep Uid /proc/1/status' | awk '{print $2}')" = 99 ] || fail 'runs as root'
t=$(date +%s); docker stop smoke >/dev/null; [ $(($(date +%s) - t)) -lt 6 ] || fail 'slow stop'
docker start smoke >/dev/null; wait_for http://localhost:18182/healthz
curl -fsS -b "$dir/jar" http://localhost:18182/api/state | grep -q '"authed":true' || fail 'login lost after a restart'

docker run -d --name smoke-demo -p 18183:8182 "$image" demo >/dev/null
wait_for http://localhost:18183/healthz
curl -fsS -c "$dir/jar2" -H "$h" -H "$j" -d '{"user":"demo","password":"demodemo"}' http://localhost:18183/api/login >/dev/null || fail 'demo login'
curl -fsS -b "$dir/jar2" http://localhost:18183/api/history | grep -Eq '"total":[0-9]{4}' || fail 'imported history'
echo 'All good.'
