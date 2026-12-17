# Kopioi tiedostoksi deploy/config.sh ja täytä omat arvot. (config.sh ei mene Gitiin.)
PROJECT_ID="net-tyolupa"   # Firebase-projektin ID = Google Cloud -projektin ID
REGION="europe-north1"                  # Hamina, Suomi
BASE_PATH="/NET"                        # alipolku, jonka alla sovellus näkyy (tyhjä = domainin juuri)
SERVICE="tyolupa"                       # Cloud Run -palvelun nimi (sama kuin firebase.json:ssa)
BUCKET="${PROJECT_ID}-tyolupa-data"     # Cloud Storage -ämpäri tietokannalle ja liitteille
VAPID_SUBJECT="mailto:oma@osoite.fi"    # yhteystieto push-palveluille
SCHEDULER_REGION="europe-west1"         # Cloud Schedulerin sijainti
