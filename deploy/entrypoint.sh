#!/bin/sh
# Käynnistys: palauta tietokanta varmuuskopiosta ja aja sovellus Litestreamin alla.
# Jos LITESTREAM_REPLICA_URL puuttuu (esim. paikallinen Docker), sovellus ajetaan suoraan.
set -e
APP="node --no-warnings server/index.js"

if [ -z "$LITESTREAM_REPLICA_URL" ] && [ -n "$GCS_BUCKET" ]; then
  export LITESTREAM_REPLICA_URL="gs://$GCS_BUCKET/db"
fi

if [ -z "$LITESTREAM_REPLICA_URL" ]; then
  echo "LITESTREAM_REPLICA_URL puuttuu: tietokantaa ei varmuuskopioida."
  exec $APP
fi

echo "Palautetaan tietokanta: $LITESTREAM_REPLICA_URL"
litestream restore -if-db-not-exists -if-replica-exists /data/tyolupa.db
exec litestream replicate -exec "$APP"
