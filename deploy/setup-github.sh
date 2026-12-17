#!/usr/bin/env bash
# Automaattinen julkaisu GitHubista: kertaluonteinen valmistelu Google Cloudissa.
# Aja Cloud Shellissä: cd ~/NET-tyolupa && git pull && bash deploy/setup-github.sh
#
# Tekee avaimettoman yhteyden (Workload Identity Federation) GitHub Actionsista
# Google Cloudiin. Vain tämän repon main-haara saa julkaista. Avaintiedostoja ei luoda.
#
# Lisäksi tallentaa nykyiset asetuksesi (deploy/config.sh, mm. DEV_MODE ja
# DEV_ACCESS_CODE) Secret Manageriin salaisuudeksi tyolupa-deploy-config, josta
# GitHubin julkaisu lukee ne. Kun muutat asetuksia myöhemmin, aja tämä skripti uudelleen.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f deploy/config.sh ] || cp deploy/config.example.sh deploy/config.sh
source deploy/config.sh

GITHUB_REPO_ID="1500513964"            # wlesaarela-dot/NET-tyolupa (pysyvä tunniste, ei muutu nimen vaihtuessa)
GITHUB_REPO_URL="https://github.com/wlesaarela-dot/NET-tyolupa"
POOL="github"
PROVIDER="net-tyolupa"
CI_SA_NAME="github-deploy"
CI_SA="${CI_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
RUN_SA="${SERVICE}-run@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

echo "== Rajapinnat"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  firebasehosting.googleapis.com cloudresourcemanager.googleapis.com >/dev/null

echo "== Julkaisijan palvelutili $CI_SA"
gcloud iam service-accounts describe "$CI_SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "$CI_SA_NAME" --display-name="GitHub Actions -julkaisu" >/dev/null
for ROLE in roles/run.admin roles/cloudbuild.builds.editor roles/artifactregistry.writer \
            roles/storage.admin roles/serviceusage.serviceUsageConsumer roles/logging.viewer \
            roles/cloudscheduler.admin roles/firebasehosting.admin roles/firebase.viewer \
            roles/iam.serviceAccountUser; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$CI_SA" \
    --role="$ROLE" --condition=None >/dev/null
done
# Julkaisu lukee ajastimen avaimen (deploy.sh päivittää Cloud Scheduler -jobin)
gcloud secrets add-iam-policy-binding tyolupa-cron-secret --member="serviceAccount:$CI_SA" \
  --role=roles/secretmanager.secretAccessor >/dev/null

echo "== Avaimeton yhteys GitHubista (Workload Identity Federation)"
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions" >/dev/null
CONDITION="assertion.repository_id == '${GITHUB_REPO_ID}' && assertion.ref == 'refs/heads/main'"
MAPPING="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref"
if gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global \
     --workload-identity-pool="$POOL" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION" >/dev/null
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --display-name="NET-tyolupa main" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION" >/dev/null
fi
gcloud iam service-accounts add-iam-policy-binding "$CI_SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository_id/${GITHUB_REPO_ID}" >/dev/null

echo "== Asetukset Secret Manageriin (tyolupa-deploy-config)"
# Arvot kirjoitetaan valmiiksi laskettuina, jotta GitHubissa saadaan täsmälleen samat.
SCHEDULER_REGION="${SCHEDULER_REGION:-europe-west1}"; DEV_MODE="${DEV_MODE:-0}"; DEV_ACCESS_CODE="${DEV_ACCESS_CODE:-}"
CONFIG=$(for V in PROJECT_ID REGION BASE_PATH SERVICE BUCKET VAPID_SUBJECT SCHEDULER_REGION DEV_MODE DEV_ACCESS_CODE; do
  printf '%s=%q\n' "$V" "${!V}"; done)
if gcloud secrets describe tyolupa-deploy-config >/dev/null 2>&1; then
  printf '%s\n' "$CONFIG" | gcloud secrets versions add tyolupa-deploy-config --data-file=- >/dev/null
else
  printf '%s\n' "$CONFIG" | gcloud secrets create tyolupa-deploy-config --data-file=- --replication-policy=automatic >/dev/null
fi
gcloud secrets add-iam-policy-binding tyolupa-deploy-config --member="serviceAccount:$CI_SA" \
  --role=roles/secretmanager.secretAccessor >/dev/null
if [[ "$DEV_MODE" == 1 ]]; then
  echo "  Tallennettu: kehitystila PÄÄLLÄ$( [[ -n "$DEV_ACCESS_CODE" ]] && echo ', pääsykoodi asetettu' || echo ', EI pääsykoodia')"
else
  echo "  Tallennettu: kehitystila pois"
fi

WIF="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"
cat <<EOF

Valmis Google Cloudin puolella. Viimeinen vaihe GitHubissa (kerran):

  1. Avaa: ${GITHUB_REPO_URL}/settings/variables/actions/new
  2. Name:  GCP_WIF_PROVIDER
     Value: ${WIF}
  3. Paina "Add variable".

(Tämä arvo ei ole salaisuus, se vain kertoo GitHubille mihin yhdistetään.)
Sen jälkeen jokainen muutos main-haaraan julkaistaan automaattisesti.
Julkaisun etenemisen näet: ${GITHUB_REPO_URL}/actions
EOF
