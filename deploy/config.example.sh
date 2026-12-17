# Asetukset. Skriptit kopioivat tämän tiedostoksi deploy/config.sh, jos sitä ei ole.
# Muokkaa deploy/config.sh:ta, jos haluat muuttaa jotain. (config.sh ei mene Gitiin.)
PROJECT_ID="net-tyolupa"   # Firebase-projektin ID = Google Cloud -projektin ID
REGION="europe-north1"                  # Hamina, Suomi
BASE_PATH=""                            # alipolku, esim. "/NET" (tyhjä = domainin juuri, esim. net.maxville.fi)
SERVICE="tyolupa"                       # Cloud Run -palvelun nimi (sama kuin firebase.json:ssa)
BUCKET="${PROJECT_ID}-tyolupa-data"     # Cloud Storage -ämpäri tietokannalle ja liitteille
VAPID_SUBJECT="mailto:$(gcloud config get-value account 2>/dev/null)"  # yhteystieto push-palveluille (oletus: oma Google-tili)
SCHEDULER_REGION="europe-west1"         # Cloud Schedulerin sijainti

# Kehitystila: ei kirjautumisikkunaa, roolinvaihtopainike, kaikki näkevät saman aineiston.
# Pidä tuotannossa "0". Kehitystilassa aseta mieluiten yhteinen pääsykoodi (ei pilkkuja).
DEV_MODE="0"
DEV_ACCESS_CODE=""
