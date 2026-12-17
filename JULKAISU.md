# TYÖLUPA – julkaisu Firebase Hostingiin ja Cloud Runiin

Selainsovellus (`public/`) tarjoillaan Firebase Hostingista, ja kaikki API-pyynnöt ohjataan Cloud Run -palveluun, jossa Node-palvelin pyörii. Sovellus toimii alipolun alla (oletus `https://maxville.fi/NET/`, asetus `BASE_PATH`) tai domainin juuressa (`BASE_PATH=""`).

```
selain ──► Firebase Hosting (maxville.fi, HTTPS)
             ├─ /NET/          public/ (staattinen)
             └─ /NET/api/** ─► Cloud Run "tyolupa" (europe-north1, 1 instanssi)
                               ├─ SQLite /data/tyolupa.db ──Litestream──► gs://ÄMPÄRI/db
                               └─ /data/uploads  = Cloud Storage -liitos gs://ÄMPÄRI/uploads
Cloud Scheduler ─ 5 min välein ─► POST /NET/api/cron/tick (vanhenemisvaroitukset)
```

## Miksi näin

- **Tietokanta pysyy SQLitena.** Palvelin käyttää tietokantaa synkronisesti, joten siirto Cloud SQL:ään olisi koko palvelinkoodin uudelleenkirjoitus. Litestream varmuuskopioi jokaisen muutoksen Cloud Storageen noin sekunnin viiveellä ja palauttaa tietokannan, kun instanssi käynnistyy. Tämä on halvin ratkaisu, ja pienelle käyttäjämäärälle riittävä.
- **Liitteet ja kuvat** tallentuvat suoraan Cloud Storage -ämpäriin, joka on liitetty kansioksi `/data/uploads`. Koodiin ei tarvittu muutoksia.
- **Yksi instanssi** (`max-instances=1`): SQLite ja reaaliaikaiset päivitykset vaativat, että kaikki pyynnöt menevät samalle palvelimelle.
- **VAPID-avaimet ja ajastimen avain** ovat Secret Managerissa, eivät koodissa.

## Koodimuutokset tätä julkaisua varten

| Muutos | Syy |
|---|---|
| Istuntoeväste `sid` → `__session` | Firebase Hosting välittää Cloud Runiin vain tämän nimisen evästeen |
| SSE-virta sulkeutuu 50 s välein (`SSE_MAX_SECONDS`), selain yhdistää uudelleen ja hakee näkymän | Hostingin kautta pyyntö katkeaa 60 sekunnissa |
| `POST /api/cron/tick` (avain `X-Cron-Secret`) | Cloud Run ei aja taustatöitä ilman pyyntöjä |
| `GET /api/health` | Terveystarkistus |
| Selainsovelluksen polut suhteellisiksi, palvelimelle `BASE_PATH`, evästeen polku `/NET` | Sovellus toimii alipolussa `/NET/`. Eväste ei sekoitu saman domainin muihin sovelluksiin |
| `Cache-Control: private, no-store` kaikkiin `/api`-vastauksiin | CDN ei saa tallentaa käyttäjäkohtaisia vastauksia |
| `Dockerfile`, `deploy/` | Litestream, käynnistysskripti, asennus- ja julkaisuskriptit |

Paikallinen käyttö toimii kuten ennenkin (`npm start`).

## Mitä tarvitset

1. Firebase-projekti **Blaze-hinnoittelulla** (Cloud Run -ohjaus vaatii laskutuksen).
2. Koneelle `gcloud` (Google Cloud CLI) ja Node.js 22. Kirjaudu: `gcloud auth login` ja `npx firebase-tools login`.
3. Pääsy oman domainin DNS-asetuksiin.

## Ensimmäinen julkaisu

```bash
cp deploy/config.example.sh deploy/config.sh   # täytä PROJECT_ID, VAPID_SUBJECT
cp .firebaserc.example .firebaserc             # täytä sama projektin ID
npm ci
bash deploy/setup.sh     # kerran: rajapinnat, ämpäri, palvelutili, salaisuudet
bash deploy/deploy.sh    # kontti Cloud Runiin, ajastin, Firebase Hosting
```

Sen jälkeen sovellus vastaa osoitteessa `https://net-tyolupa.web.app/NET/`. Avaa se ja rekisteröi tilaajaorganisaatio. Testiaineiston (`npm run seed`) voi ajaa vain paikallisesti, joten tyhjästä aloittaminen on tuotannossa oikea tapa.

Myöhemmät päivitykset: `bash deploy/deploy.sh` (tai `run` / `hosting` erikseen).

## Domain: maxville.fi/NET

Yksi domain voi olla liitettynä vain yhteen Firebase Hosting -sivustoon, ja Hosting voi ohjata pyyntöjä vain saman projektin Cloud Runiin. Siksi tapa riippuu siitä, missä `maxville.fi` on nyt.

**A. maxville.fi ei ole käytössä, tai sen voi siirtää projektiin net-tyolupa**
1. Firebase-konsoli (net-tyolupa) → **Hosting** → **Add custom domain** → `maxville.fi` (ja halutessa `www.maxville.fi`).
2. Lisää Firebasen näyttämät DNS-tietueet (TXT + A) domainin DNS-palveluun.
3. Odota. Todennus vie yleensä minuutteja, SSL-varmenne enintään 24 h.
4. Sovellus näkyy osoitteessa `https://maxville.fi/NET/`. Domainin juureen voi lisätä oman etusivun kansioon `build/hosting/` (esim. tiedosto `index.html`).

**B. maxville.fi on jo Firebase Hostingissa toisessa projektissa**
Domainia ei voi liittää kahteen projektiin. Vaihtoehdot:
- Julkaise TYÖLUPA samaan projektiin kuin nykyinen sivusto: aseta `PROJECT_ID` siihen projektiin ja lisää nykyisen sivuston `firebase.json`-tiedostoon ohjaus `/NET/api/**` → Cloud Run `tyolupa` sekä kansio `NET/` julkaistaviin tiedostoihin.
- Tai käytä alidomainia, esim. `net.maxville.fi`, projektissa net-tyolupa (`BASE_PATH=""`). Tämä on yksinkertaisin, eikä nykyiseen sivustoon kosketa.

**C. maxville.fi on muualla (esim. webhotelli, WordPress)**
Polku `/NET` toimii vain, jos nykyinen palvelin osaa välittää sen eteenpäin osoitteeseen `https://net-tyolupa.web.app/NET/` (käänteinen välityspalvelin). Webhotelleissa tämä ei yleensä onnistu, joten käytä alidomainia `net.maxville.fi` kuten kohdassa B.

Push-ilmoitukset ja PWA-asennus toimivat vain HTTPS:llä, joten testaa niitä vasta, kun varmenne on valmis.

## Hyvä tietää

- **Kustannukset.** Cloud Run laskuttaa niin kauan kuin pyyntö on auki. Reaaliaikainen yhteys pitää pyynnön auki koko ajan, kun sovellus tai valvomonäyttö on näkyvissä. Satunnaisessa testauksessa kulu jää pääosin ilmaiskiintiöön. Jos valvomonäyttö on auki ympäri vuorokauden, kulu on suuruusluokkaa 40–60 € kuukaudessa (1 vCPU, 512 MB). Aseta Google Cloudiin budjettihälytys.
- **Julkaisun aikainen päällekkäisyys.** Uuden version käynnistyessä vanha instanssi voi vielä hetken ottaa vastaan kirjoituksia. Julkaise, kun kukaan ei ole kirjaamassa, jotta mitään ei katoa.
- **Kylmäkäynnistys.** Jos pyyntöjä ei ole hetkeen, instanssi sammuu. Ensimmäinen pyyntö palauttaa tietokannan ja kestää muutaman sekunnin. `--min-instances=1` poistaa viiveen, mutta maksaa jatkuvasti.
- **Liitteen enimmäiskoko** on 25 MB (`MAX_UPLOAD_MB`). Cloud Runin raja pyynnölle on 32 MB.
- **Varmuuskopio** on ämpärissä `gs://ÄMPÄRI/db`. Palautus omalle koneelle: `litestream restore -o tyolupa.db gs://ÄMPÄRI/db`.
- **Reaaliaikaisuus.** Jos Hosting puskuroi virran, päivitykset voivat viivästyä enintään 50 sekuntia. Silloin näkymä silti päivittyy aina uudelleenyhdistyksessä. Jos viive haittaa, ratkaisu on Cloud Runin oma domainliitos tai kuormantasaaja Hostingin sijaan.
