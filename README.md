# LOCKOUT (ent. TYÖLUPA) – työlupa-, NET- ja työmaalupajärjestelmä

Selainpohjainen sovellus (PWA) työlupien, nollaenergiatilojen (NET), työmaalupien ja urakoitsijoiden työtuntien hallintaan.

## Käynnistys

Vaatii Node.js 22.5 tai uudemman.

```bash
npm install
npm run seed     # valinnainen: esimerkkiaineisto, salasana kaikille demo1234
npm start        # http://localhost:3000
npm test         # sääntöjen päästä päähän -testit
```

Esimerkkitunnukset (`npm run seed`):

| Rooli | Sähköposti |
|---|---|
| Tilaajan pääkäyttäjä | admin@demo.fi |
| Työnjohtaja | tj@demo.fi |
| Tuotannon insinööri (NET-lukituslistat, työpöytä) | insinoori@demo.fi |
| Operaattori (kenttälukitsija, tabletti) | valvomo@demo.fi |
| Urakoitsijan pääkäyttäjä | urakoitsija@demo.fi |
| Työntekijä | matti@demo.fi |

Valvomonäyttö: `/board.html?t=demo-naytto`

### Kehitystila (DEV_MODE)

Kehitystilassa kirjautumisikkunaa ei ole. Sovellus avautuu suoraan tehtaan pääkäyttäjänä, ja vasemmassa alakulmassa on **🔁-roolinvaihtopainike**, josta voi vaihtaa tehtaan (tilaajan), urakoitsijan ja urakoitsijan työntekijän käyttäjiin. Kaikki käyttävät samaa tietokantaa, joten kaikki näkevät samat tiedot. Tyhjään tietokantaan lisätään esimerkkiaineisto automaattisesti.

```bash
DEV_MODE=1 npm start                               # ei kirjautumista
DEV_MODE=1 DEV_ACCESS_CODE=yhteinenkoodi npm start # yhteinen pääsykoodi kysytään kerran
```

Ilman `DEV_MODE`-muuttujaa (oletus) oikea kirjautuminen on käytössä, eikä roolinvaihtoa ole.

## Toiminnot

- **Tunnukset ja roolit**: tilaaja (pääkäyttäjä, työnjohtaja, tuotannon insinööri, operaattori), urakoitsija (pääkäyttäjä, työntekijä). Tilaaja ja urakoitsija rekisteröityvät itse. Urakoitsija liittyy tilaajaan tämän liittymiskoodilla. Urakoitsija lisää työntekijän henkilöstöönsä, ja työntekijä luo tunnuksen itse yrityskoodilla.
- **Laitokset ja konekanta**: laitokset, laitepositiot (hierarkia, energialähteet), laitekuvat. Tiedostokansiot (esim. PI-kaaviot) laitoksittain.
- **Työluvat**: yleinen työ, tulityö, säiliötyö ja kaivuutyö, kullekin oma tarkistuslista. Työnumero tuntiseurantaa varten.
- **NET-kaavakkeet**: erotuskohdat (mitä lukitaan, energiamuoto, erotustapa, lukon nro), PI-kaavioiden liittäminen. Kenttäpäätteellä kohdat lukitaan ja nollaenergia varmistetaan, ja muutokset näkyvät kaikille reaaliajassa.
- **Tuotannon insinööri (työpöytä)**: laatii NET-lukituslistan positionumerolla, järjestää kohdat lukitusjärjestykseen (↑↓), merkitsee käsiventtiilit ja lähettää listan kentälle. Uutta listaa tehdessä näkyvät positiolle (ja sen alapositioille) aiemmin tehdyt lukituslistat, ja hyvän listan voi ottaa pohjaksi. **NET-kirjastosta** (`#/net-library`) haetaan kaikkia aiempia listoja ja pohjia position, otsikon tai erotuskohdan mukaan.
- **Operaattori (tabletti)**: etusivulla on kentälle lähetettyjen lukituslistojen lista. Kohteen lista avautuu vaihe kerrallaan, ja kohdat kuitataan valmiiksi annetussa järjestyksessä (palvelin estää järjestyksen ohittamisen). Käsiventtiileistä otetaan tabletin kameralla todistuskuva. Pääkäyttäjä valitsee asetuksista, onko kuva pakollinen vai vahva suositus (ohitus vaatii vahvistuksen ja näkyy listassa). Purettaessa lukitukset poistetaan käänteisessä järjestyksessä.
- **Lukon numero NFC-tagista**: lukkojen avaimissa on NFC-tagit. Kun operaattori painaa Kuittaa valmiiksi / Lukitse eikä lukon numeroa vielä ole, sovellus pyytää tagia ja lukee sen laitteen NFC:llä. Numero tulee lukkorekisteristä (tagin UID → lukon numero, #/locks, pääkäyttäjä ja työnjohtaja ylläpitävät) tai tagiin kirjoitetusta tekstistä. Sama lukko ei voi olla kiinni kahdessa kohdassa yhtä aikaa (palvelin estää). Asetus: lukon numero pakollinen (oletus) tai valinnainen. **Rajoitus:** Web NFC toimii vain Android-laitteen Chromessa HTTPS-yhteydellä; iPhonessa, iPadissa ja tietokoneella lukon numero syötetään käsin.
- **Säännöt (palvelin valvoo)**:
  - Jos työluvassa on valittu "NET-tila vaaditaan", lupa jää tilaan *Odottaa NET-tilaa*, eikä sitä voi myöntää ennen kuin NET on merkitty valmiiksi.
  - NET-tilan voi merkitä valmiiksi vasta, kun kaikki kohdat on lukittu ja varmistettu.
  - NET-tilan lukituksia ei voi poistaa ennen kuin kaikki siihen liitetyt työluvat on kuitattu valmiiksi (tai peruttu).
  - Työluvan sulkee (työ valmis) vain luvan laatija, myöntäjä tai vuoromestari (rooli Työnjohtaja). Pääkäyttäjä ylläpitää järjestelmää eikä sulje toisten lupia. Työntekijä ja urakoitsija ilmoittavat työn valmiiksi, ja sulkijat saavat siitä ilmoituksen.
  - Työlupaa ei voi myöntää urakoitsijan henkilölle ilman voimassa olevaa työmaalupaa koko luvan ajalle. Vaatimuksen voi kytkeä pois asetuksista.
  - Vanhenevista ja vanhentuneista, kuittaamattomista luvista lähtee ilmoitus (varoitusaika asetuksissa).
  - Tuntikirjauksesta tulee varoitus, jos työntekijällä ei ollut työnumerolle voimassa olevaa työlupaa koko ajalle.
- **Purkuilmoitus**: tilaaja voi lähettää NET-tilan purkuilmoituksen, joka menee push-ilmoituksena luvan työntekijöille ja urakoitsijalle.
- **Työmaaluvat**: urakoitsija hakee, tilaaja hyväksyy, hylkää tai perua.
- **Työtunnit**: toimittaja syöttää, tilaaja kuittaa. Tilaaja näkee työnumeroille kertyneet tunnit.
- **Pohjat**: toistuvan työn työlupa tai NET-kaavake tallennetaan pohjaksi ja käytetään uudelleen.
- **Hälytä apua**: punainen painike näkyy aina, myös ennen kirjautumista. Se avaa ensin soittopainikkeet (asiakkaan omat numerot, esim. tehtaan palokunta ja 112), puhelussa kerrottavat tiedot (osoite ja portti, työ, taso, pilari, lähin ovi), toimintaohjeen ja turvallisuustiedot. Hälytys valvomoon, vuoromestareille ja muille asiakkaan valitsemille lähtee vasta liukukytkimellä, ja sen voi perua. Vastaanottajalle hälytys aukeaa koko näytölle äänen kanssa, ja "Nähty, olen tulossa" näkyy pyytäjälle. Kaikki jää lokiin (`#/alarms`) ja näkyy valvomonäytöllä. Asiakkaan protokolla on asetuksissa. **Rajat:** sovellus ei korvaa hätänumeroon soittamista. Push-ilmoitus voi myöhästyä tai jäädä tulematta (äänetön puhelin, iPhonessa sovellus asentamatta kotivalikkoon), joten hälytys näkyy aina myös valvomonäytöllä. Soittonumerot ja ohjeet tallentuvat laitteelle ja toimivat ilman verkkoa. Hälytys, joka ei lähtenyt, näytetään selvästi, ja sitä yritetään uudelleen.
- **Soitto luvalta**: luvan laatijan, myöntäjän ja työntekijöiden numerot ovat napautettavia, ja sovellus kysyy ennen soittoa "Soitetaanko?".
- **Valvomonäyttö**: TV- tai PC-näytölle voimassa olevat työt ja NET-tilat, päivittyy reaaliajassa ilman kirjautumista (salainen osoite, uusittavissa asetuksista).
- **Tumma teema** oletuksena, vaalea kytkimellä. Mobiili- ja tablettinäkymät, PWA-asennus kotivalikkoon.

## Tuotantokäyttö

- PWA ja push-ilmoitukset vaativat **HTTPS**-yhteyden. Aja sovellus esim. käänteisvälityspalvelimen (Caddy, nginx) takana.
- Tiedot ja ladatut tiedostot tallentuvat hakemistoon `DATA_DIR` (oletus `./data`): SQLite-tietokanta ja `uploads/`. Varmuuskopioi tämä hakemisto.
- Docker: `docker build -t tyolupa . && docker run -p 8080:8080 -v tyolupa-data:/data tyolupa`
- Firebase Hosting + Cloud Run: katso **[JULKAISU.md](JULKAISU.md)** (julkaisu onnistuu kokonaan selaimessa Google Cloud Shellissä).

Ympäristömuuttujat:

| Muuttuja | Kuvaus |
|---|---|
| `PORT` | Portti (oletus 3000) |
| `DATA_DIR` | Tietokannan ja tiedostojen hakemisto |
| `NODE_ENV=production` | Evästeet vain HTTPS:llä |
| `VAPID_PUBLIC`, `VAPID_PRIVATE`, `VAPID_SUBJECT` | Push-avaimet (luodaan automaattisesti, jos puuttuvat) |
| `MAX_UPLOAD_MB` | Tiedoston enimmäiskoko (oletus 25) |
| `SESSION_COOKIE` | Istuntoevästeen nimi (oletus `__session`, Firebase Hostingin vaatima) |
| `SSE_MAX_SECONDS` | Reaaliaikavirran enimmäiskesto sekunteina (0 = rajaton, Cloud Runissa 50) |
| `CRON_SECRET` | Avain ajastimen kutsulle `POST /api/cron/tick` |
| `LITESTREAM_REPLICA_URL` tai `GCS_BUCKET` | Tietokannan jatkuva varmuuskopio (kontissa) |

## Rakenne

```
server/db.js        tietokantataulut
server/services.js  säännöt, ilmoitukset, push, reaaliaikaiset tapahtumat
server/index.js     REST-rajapinta ja valvomonäytön rajapinta
public/             selainsovellus (app.js), valvomonäyttö (board.html), service worker
test/               testit
```
