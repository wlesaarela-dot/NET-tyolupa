#!/usr/bin/env bash
# Kertaluonteinen Google Cloud -valmistelu. Aja: bash deploy/setup.sh
# Ottaa käyttöön rajapinnat, luo ämpärin, palvelutilin, salaisuudet ja ajastimen.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f deploy/config.sh ] || cp deploy/config.example.sh deploy/config.sh
source deploy/config.sh
SA="${SERVICE}-run@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID"

echo "== Rajapinnat"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com cloudscheduler.googleapis.com storage.googleapis.com

echo "== Rakennusoikeudet (Cloud Build käyttää oletuspalvelutiliä)"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --role=roles/run.builder --condition=None >/dev/null

echo "== Ämpäri gs://$BUCKET"
gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 || \
  gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention

echo "== Palvelutili $SA"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "${SERVICE}-run" --display-name="TYÖLUPA Cloud Run"
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectUser >/dev/null

echo "== Salaisuudet (VAPID-avaimet ja ajastimen avain)"
make_secret() { # nimi arvo
  if ! gcloud secrets describe "$1" >/dev/null 2>&1; then
    printf '%s' "$2" | gcloud secrets create "$1" --data-file=- --replication-policy=automatic
  else
    echo "  $1 on jo olemassa, ei muuteta"
  fi
  gcloud secrets add-iam-policy-binding "$1" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor >/dev/null
}
KEYS=$(npx --yes web-push generate-vapid-keys --json)
make_secret tyolupa-vapid-public  "$(node -e "console.log(JSON.parse(process.argv[1]).publicKey)" "$KEYS")"
make_secret tyolupa-vapid-private "$(node -e "console.log(JSON.parse(process.argv[1]).privateKey)" "$KEYS")"
make_secret tyolupa-cron-secret   "$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"

echo "Valmis. Seuraavaksi: bash deploy/deploy.sh"
