# TYÖLUPA – julkaisu Firebase Hostingiin ja Cloud Runiin

Selainsovellus (`public/`) tarjoillaan Firebase Hostingista, ja kaikki API-pyynnöt ohjataan Cloud Run -palveluun, jossa Node-palvelin pyörii. Suositeltu osoite on alidomain `https://net.maxville.fi/` (`BASE_PATH=""`). Sovellus toimii tarvittaessa myös alipolussa, esim. `/NET/` (`BASE_PATH="/NET"`).

```
selain ──► Firebase Hosting, projekti net-tyolupa (net.maxville.fi, HTTPS)
             ├─ /          public/ (staattinen)
             └─ /api/** ─► Cloud Run "tyolupa" (europe-north1, 1 instanssi)
                               ├─ SQLite /data/tyolupa.db ──Litestream──► gs://ÄMPÄRI/db
                               └─ /data/uploads  = Cloud Storage -liitos gs://ÄMPÄRI/uploads
Cloud Scheduler ─ 5 min välein ─► POST /api/cron/tick (vanhenemisvaroitukset)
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
| Selainsovelluksen polut suhteellisiksi, palvelimelle `BASE_PATH`, evästeen polku seuraa sitä | Sovellus toimii myös alipolussa (esim. `/NET/`), eikä eväste sekoitu saman domainin muihin sovelluksiin |
| `Cache-Control: private, no-store` kaikkiin `/api`-vastauksiin | CDN ei saa tallentaa käyttäjäkohtaisia vastauksia |
| `Dockerfile`, `deploy/` | Litestream, käynnistysskripti, asennus- ja julkaisuskriptit |

Paikallinen käyttö toimii kuten ennenkin (`npm start`).

## Julkaisu selaimessa (Google Cloud Shell)

Omalle koneelle ei tarvitse asentaa mitään. Google Cloud Shell on selaimessa toimiva komentorivi, jossa git, Node.js, gcloud ja Firebase-työkalut ovat valmiina. Se on maksuton.

### 1. Ota laskutus käyttöön (kerran)

1. Avaa [Firebase-konsoli](https://console.firebase.google.com/) ja valitse projekti **net-tyolupa**.
2. Vasemmasta alakulmasta **Upgrade** → valitse **Blaze** (maksu käytön mukaan). Cloud Run toimii vain Blaze-tasolla.
3. Suositus: aseta samalla budjettihälytys, esim. 20 €/kk. Hälytys lähettää sähköpostin, mutta ei pysäytä palvelua.

### 2. Avaa koodi Cloud Shellissä

Avaa tämä linkki. Kirjaudu samalla Google-tilillä kuin Firebaseen ja hyväksy, kun Cloud Shell kysyy luottamuksesta repoon:

**https://shell.cloud.google.com/cloudshell/editor?cloudshell_git_repo=https://github.com/wlesaarela-dot/NET-tyolupa**

Ruudun alaosaan aukeaa komentorivi, joka on jo kansiossa `NET-tyolupa`. Kirjoita komennot sinne ja paina Enter jokaisen rivin jälkeen. Jos komentorivi ei ole kansiossa, aja ensin `cd ~/NET-tyolupa`.

### 3. Valitse projekti

```bash
gcloud config set project net-tyolupa
```

Cloud Shell käyttää Google-tiliäsi automaattisesti, joten erillistä kirjautumista ei tarvita. Jos Cloud Shell kysyy lupaa (Authorize), hyväksy.

### 4. Valmistele Google Cloud (kerran, noin 2 min)

```bash
bash deploy/setup.sh
```

Jos se kysyy jotain (esim. `Y/n`), vastaa `Y`.

### 5. Julkaise (noin 5 min)

```bash
bash deploy/deploy.sh
```

Lopuksi skripti tulostaa osoitteen, esim. `https://net-tyolupa.web.app/`. Avaa se ja rekisteröi ensin tilaajaorganisaatio välilehdeltä **Uusi tilaaja**. Rekisteröitynyt käyttäjä on organisaationsa pääkäyttäjä. Demotunnukset (admin@demo.fi ym.) ovat vain paikallisessa testiaineistossa, eivät julkaistussa versiossa.

### Päivitykset myöhemmin: automaattinen julkaisu GitHubista

Kun automaattinen julkaisu on otettu käyttöön (alla), riittää että muutos viedään GitHubin `main`-haaraan. GitHub ajaa testit ja julkaisee palvelimen ja selainsovelluksen itsestään noin 5 minuutissa. Etenemisen näet repon **Actions**-välilehdeltä. Jos testit epäonnistuvat, mitään ei julkaista.

**Käyttöönotto (kerran, noin 3 min):**

1. Cloud Shellissä:
   ```bash
   cd ~/NET-tyolupa && git pull && bash deploy/setup-github.sh
   ```
2. Skripti tulostaa lopuksi linkin ja arvon. Avaa linkki, kirjoita **Name**-kenttään `GCP_WIF_PROVIDER`, liitä **Value**-kenttään tulostettu arvo ja paina **Add variable**.
3. Valmis. Ensimmäisen julkaisun voi käynnistää heti: repon **Actions** → **Julkaisu** → **Run workflow**.

Yhteys on avaimeton (Workload Identity Federation): mitään salasanaa tai avaintiedostoa ei tallenneta GitHubiin, ja vain tämän repon `main`-haara saa julkaista.

Skripti tallentaa nykyiset asetuksesi (`deploy/config.sh`, myös kehitystila ja pääsykoodi) Google Cloudin Secret Manageriin, josta GitHub lukee ne joka julkaisussa. **Kun muutat asetuksia** (esim. kehitystilan pois), muokkaa `deploy/config.sh`:ta Cloud Shellissä ja aja `bash deploy/setup-github.sh` uudelleen. Seuraava julkaisu käyttää uusia arvoja; voit käynnistää sen heti Actions-välilehdeltä (**Run workflow**).

Käsin julkaisu toimii edelleen: `cd ~/NET-tyolupa && git pull && bash deploy/deploy.sh`

Asetukset ovat tiedostossa `deploy/config.sh` (luodaan automaattisesti). Oletukset käyvät sellaisinaan.

### Kehitystila (ei kirjautumista, roolinvaihto)

Kehitysvaiheessa sovelluksen voi julkaista ilman kirjautumisikkunaa: jokainen avaa osoitteen, näkee saman aineiston ja vaihtaa roolia (tehdas, urakoitsija, urakoitsijan työntekijä) vasemman alakulman 🔁-painikkeesta. Aseta samalla yhteinen pääsykoodi, jotta osoitteen löytävä ulkopuolinen ei pääse sisään. Koodi kysytään kerran per selain.

Kytke päälle Cloud Shellissä (vaihda koodi omaksesi, ei pilkkuja):

```bash
cd ~/NET-tyolupa && git pull
sed -i '/^DEV_MODE=/d;/^DEV_ACCESS_CODE=/d' deploy/config.sh
echo 'DEV_MODE="1"' >> deploy/config.sh
echo 'DEV_ACCESS_CODE="oma-yhteinen-koodi"' >> deploy/config.sh
bash deploy/deploy.sh
bash deploy/setup-github.sh   # vain jos automaattinen julkaisu on käytössä: tallentaa asetukset GitHubin käyttöön
```

Jos tietokanta on tyhjä, esimerkkiaineisto (Esimerkki Tehdas Oy, Asennus ja Huolto Oy, Matti Asentaja ym.) lisätään automaattisesti. Jos siellä on jo dataa, roolinvalitsimessa näkyvät olemassa olevat käyttäjät.

Kun siirrytään oikeaan käyttöön, kytke pois:

```bash
cd ~/NET-tyolupa && sed -i 's/^DEV_MODE=.*/DEV_MODE="0"/' deploy/config.sh && bash deploy/deploy.sh run && bash deploy/setup-github.sh
```

### Jos jokin menee pieleen

- **"Billing account ... not found" tai "requires billing"**: Blaze-taso puuttuu, katso kohta 1.
- **"PERMISSION_DENIED" rakennuksessa**: aja `bash deploy/setup.sh` uudelleen ja sen jälkeen `bash deploy/deploy.sh`.
- **Firebase: "Failed to authenticate"**: aja `firebase login --no-localhost`, avaa näytetty linkki, kirjaudu ja liitä saamasi koodi komentoriville.
- **GitHubin julkaisu epäonnistuu "GCP_WIF_PROVIDER puuttuu"**: käyttöönoton kohta 2 on tekemättä.
- **GitHubin julkaisu: "Permission denied" tai "PERMISSION_DENIED"**: aja Cloud Shellissä `bash deploy/setup-github.sh` uudelleen ja käynnistä julkaisu Actions-välilehdeltä (**Re-run jobs**).
- Muussa tapauksessa kopioi virheilmoitus projektin keskusteluun.

## Domain

`maxville.fi` on jo Firebase Hostingissa toisessa projektissa. Yhden domainin voi liittää vain yhteen Hosting-sivustoon, ja Hostingin `run`-ohjaus toimii vain saman projektin Cloud Runiin. Siksi polku `maxville.fi/NET` ei voi osoittaa suoraan projektiin net-tyolupa.

### Suositus: alidomain net.maxville.fi

Nykyiseen maxville.fi-sivustoon ei tarvitse koskea, ja projektit pysyvät erillään.

1. Pidä `deploy/config.sh`:ssa `BASE_PATH=""`.
2. Firebase-konsoli, projekti **net-tyolupa** → **Hosting** → **Add custom domain** → `net.maxville.fi`.
3. Lisää Firebasen näyttämät DNS-tietueet (yleensä TXT ja A) siihen palveluun, jossa maxville.fi:n DNS on. Tietueet koskevat vain alidomainia `net`, joten pääsivusto ei muutu.
4. Odota. Todennus vie yleensä minuutteja, SSL-varmenne enintään 24 h.
5. Valinnainen: jos haluat, että `maxville.fi/NET` vie sovellukseen, lisää **toisen projektin** `firebase.json`-tiedostoon uudelleenohjaus ja julkaise se siellä:
   ```json
   "redirects": [
     { "source": "/NET", "destination": "https://net.maxville.fi/", "type": 302 },
     { "source": "/NET/**", "destination": "https://net.maxville.fi/", "type": 302 }
   ]
   ```
   Osoiterivillä näkyy tämän jälkeen net.maxville.fi.

### Vaihtoehto: maxville.fi/NET aidosti samassa osoitteessa

Tämä onnistuu vain, jos TYÖLUPA julkaistaan samaan Firebase-projektiin kuin maxville.fi. En suosittele sitä:
- Cloud Run, ämpäri ja salaisuudet pitää luoda siihen projektiin (`PROJECT_ID` = toinen projekti, `BASE_PATH="/NET"`).
- Hosting-julkaisu korvaa aina koko sivuston sisällön. TYÖLUPAn tiedostot (`NET/`-kansio) ja ohjaus `/NET/api/**` pitää lisätä toisen projektin omaan julkaisukansioon ja `firebase.json`-tiedostoon. Muuten kahden repon julkaisut pyyhkivät toistensa tiedostot.
- Tämän repon `deploy.sh hosting` -vaihetta ei voi silloin käyttää.

Push-ilmoitukset ja PWA-asennus toimivat vain HTTPS:llä, joten testaa niitä vasta, kun varmenne on valmis.

## Hyvä tietää

- **Kustannukset.** Cloud Run laskuttaa niin kauan kuin pyyntö on auki. Reaaliaikainen yhteys pitää pyynnön auki koko ajan, kun sovellus tai valvomonäyttö on näkyvissä. Satunnaisessa testauksessa kulu jää pääosin ilmaiskiintiöön. Jos valvomonäyttö on auki ympäri vuorokauden, kulu on suuruusluokkaa 40–60 € kuukaudessa (1 vCPU, 512 MB). Aseta Google Cloudiin budjettihälytys.
- **Julkaisun aikainen päällekkäisyys.** Uuden version käynnistyessä vanha instanssi voi vielä hetken ottaa vastaan kirjoituksia. Julkaise, kun kukaan ei ole kirjaamassa, jotta mitään ei katoa.
- **Kylmäkäynnistys.** Jos pyyntöjä ei ole hetkeen, instanssi sammuu. Ensimmäinen pyyntö palauttaa tietokannan ja kestää muutaman sekunnin. `--min-instances=1` poistaa viiveen, mutta maksaa jatkuvasti.
- **Liitteen enimmäiskoko** on 25 MB (`MAX_UPLOAD_MB`). Cloud Runin raja pyynnölle on 32 MB.
- **Varmuuskopio** on ämpärissä `gs://ÄMPÄRI/db`. Palautus omalle koneelle: `litestream restore -o tyolupa.db gs://ÄMPÄRI/db`.
- **Reaaliaikaisuus.** Jos Hosting puskuroi virran, päivitykset voivat viivästyä enintään 50 sekuntia. Silloin näkymä silti päivittyy aina uudelleenyhdistyksessä. Jos viive haittaa, ratkaisu on Cloud Runin oma domainliitos tai kuormantasaaja Hostingin sijaan.
