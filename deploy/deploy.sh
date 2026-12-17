#!/usr/bin/env bash
# Julkaisu: rakentaa kontin, päivittää Cloud Runin ja Firebase Hostingin.
# Aja: bash deploy/deploy.sh          (molemmat)
#      bash deploy/deploy.sh run      (vain palvelin)
#      bash deploy/deploy.sh hosting  (vain selainsovellus)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f deploy/config.sh ] || cp deploy/config.example.sh deploy/config.sh
source deploy/config.sh
BASE_PATH="${BASE_PATH%/}"
SA="${SERVICE}-run@${PROJECT_ID}.iam.gserviceaccount.com"
WHAT="${1:-all}"
DEV_MODE="${DEV_MODE:-0}"
DEV_ACCESS_CODE="${DEV_ACCESS_CODE:-}"
case "$DEV_ACCESS_CODE" in *,*) echo "DEV_ACCESS_CODE ei saa sisältää pilkkuja"; exit 1;; esac
if [[ "$DEV_MODE" == 1 ]]; then
  if [[ -n "$DEV_ACCESS_CODE" ]]; then echo "!! KEHITYSTILA: kirjautuminen pois, sisään pääsee yhteisellä pääsykoodilla"
  else echo "!! KEHITYSTILA ILMAN PÄÄSYKOODIA: kuka tahansa osoitteen tietävä pääsee sisään"; fi
else
  echo "Kehitystila pois (DEV_MODE=$DEV_MODE deploy/config.sh:ssa): normaali kirjautuminen, ei roolinvaihtopainiketta"
fi
if [[ "$WHAT" == run ]]; then
  echo "Huom: 'run' päivittää vain palvelimen. Selainsovellus (Firebase Hosting) päivittyy komennolla: bash deploy/deploy.sh"
fi

if [[ "$WHAT" == all || "$WHAT" == run ]]; then
  echo "== Cloud Run: $SERVICE ($REGION)"
  # max-instances=1: SQLite ja reaaliaikaiset tapahtumat vaativat yhden instanssin.
  gcloud run deploy "$SERVICE" --quiet --project="$PROJECT_ID" --region="$REGION" --source=. \
    --service-account="$SA" --allow-unauthenticated \
    --execution-environment=gen2 --cpu=1 --memory=512Mi \
    --min-instances=0 --max-instances=1 --concurrency=250 --timeout=300 \
    --add-volume="name=uploads,type=cloud-storage,bucket=$BUCKET,mount-options=only-dir=uploads;uid=1000;gid=1000" \
    --add-volume-mount="volume=uploads,mount-path=/data/uploads" \
    --set-env-vars="BASE_PATH=$BASE_PATH,GCS_BUCKET=$BUCKET,SSE_MAX_SECONDS=50,VAPID_SUBJECT=$VAPID_SUBJECT,MAX_UPLOAD_MB=25,DEV_MODE=$DEV_MODE,DEV_ACCESS_CODE=$DEV_ACCESS_CODE" \
    --set-secrets="VAPID_PUBLIC=tyolupa-vapid-public:latest,VAPID_PRIVATE=tyolupa-vapid-private:latest,CRON_SECRET=tyolupa-cron-secret:latest"

  # Ajastin: vanhenevien lupien tarkistus 5 minuutin välein
  URL=$(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format='value(status.url)')
  CRON=$(gcloud secrets versions access latest --secret=tyolupa-cron-secret --project="$PROJECT_ID")
  JOB_ARGS=(--project="$PROJECT_ID" --location="${SCHEDULER_REGION:-europe-west1}" --schedule="*/5 * * * *" --time-zone="Europe/Helsinki"
    --uri="$URL$BASE_PATH/api/cron/tick" --http-method=POST)
  # Huom: create käyttää lippua --headers, update taas --update-headers.
  if gcloud scheduler jobs describe tyolupa-tick --project="$PROJECT_ID" --location="${SCHEDULER_REGION:-europe-west1}" >/dev/null 2>&1; then
    gcloud scheduler jobs update http tyolupa-tick "${JOB_ARGS[@]}" --update-headers="X-Cron-Secret=$CRON" >/dev/null
  else
    gcloud scheduler jobs create http tyolupa-tick "${JOB_ARGS[@]}" --headers="X-Cron-Secret=$CRON" >/dev/null
  fi
  echo "Cloud Run: $URL"
fi

if [[ "$WHAT" == all || "$WHAT" == hosting ]]; then
  echo "== Firebase Hosting"
  # Selainsovellus kopioidaan alipolkuun build/hosting$BASE_PATH/ ja firebase.json päivitetään asetuksista
  rm -rf build/hosting && mkdir -p "build/hosting$BASE_PATH" && cp -r public/. "build/hosting$BASE_PATH/"
  # Uusi välimuistiversio jokaiseen julkaisuun, jotta selaimet hylkäävät vanhan sovelluskuoren
  BUILD_ID="$(git rev-parse --short HEAD 2>/dev/null || echo nogit)-$(date +%Y%m%d%H%M%S)"
  sed -i "s/^const CACHE = '[^']*';/const CACHE = 'tyolupa-$BUILD_ID';/" "build/hosting$BASE_PATH/sw.js"
  grep -q "tyolupa-$BUILD_ID" "build/hosting$BASE_PATH/sw.js" || { echo "sw.js:n välimuistiversion päivitys epäonnistui"; exit 1; }
  node -e '
    const fs = require("fs"); const [base, service, region] = process.argv.slice(1);
    const f = JSON.parse(fs.readFileSync("firebase.json", "utf8")); const h = f.hosting;
    h.redirects = base ? [{ source: base, destination: base + "/", type: 301 }] : [];
    h.rewrites = [{ source: base + "/api/**", run: { serviceId: service, region } }];
    fs.writeFileSync("firebase.json", JSON.stringify(f, null, 2) + "\n");
  ' "$BASE_PATH" "$SERVICE" "$REGION"
  if command -v firebase >/dev/null; then FIREBASE=firebase; else FIREBASE="npx --yes firebase-tools"; fi
  $FIREBASE deploy --only hosting --project "$PROJECT_ID"
  echo "Valmis: https://${PROJECT_ID}.web.app${BASE_PATH}/"
fi
