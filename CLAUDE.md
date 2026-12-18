# LOCKOUT (ent. TYÖLUPA)

Työlupa- ja NET-työkalu (NET = nollaenergiatila). Käyttöliittymä on suomeksi. Yleiskuvaus: `README.md`, julkaisu: `JULKAISU.md`.

## Komennot
- Testit: `npm ci && npm test`
- Selaindemo: `cd demo && npm ci && node build.mjs` → `demo/dist/index.html`
- Julkaisu tehdään Google Cloud Shellissä: `bash deploy/deploy.sh`. Demotiedostoa ei saa viedä julkaistun sovelluksen tilalle.

## Nimi
Käyttäjälle näkyvä nimi on LOCKOUT. Tekniset tunnukset pysyvät ennallaan: Firebase-projekti `net-tyolupa`, Cloud Run -palvelu `tyolupa`, tietokanta `tyolupa.db`, salaisuudet ja ämpäri. Niiden muuttaminen katkaisisi yhteyden nykyisiin tietoihin.

## Ilme
- Värit: musta `#141415`, punainen `#DE1F1A`, valkoinen. Muuttujat ovat `public/styles.css`:n alussa.
- `--brand` (punainen) on vain logolle. Käyttöliittymässä punainen tarkoittaa hälytystä (`--danger`): purkupyyntö, vanhentunut lupa.
- Painikkeet ovat mustavalkoisia (`--accent`). Keltaoranssi (`--warn`) on varattu tiloille: lukittu, lukitus kesken, vanhenee pian.
- Täytettyjen tilavärien päällä teksti on `--on-status`, ei valkoinen, jotta kontrasti riittää molemmissa teemoissa.
- Tila kerrotaan aina myös tekstillä, ei pelkällä värillä.
- Logo: ensimmäinen O on riippulukko ja samalla nolla; lukko ja OUT punaisella. Tiedostot: `brand/`, koodissa `LOGO` (`public/app.js`), kuvake `public/icon.svg`.
- Slogan: "Turvallinen työ lähtee nollasta".

## Tehdyt päätökset
- Työluvan kenttä on "Työnsuorittaja" (ennen "Urakoitsija"). Käyttäjäroolit ja muut näkymät käyttävät vielä sanaa urakoitsija.
- Erotustavoissa on "Turvakytkin".
- Erotuskohdan nimi on valinnainen. Tyhjänä palvelin käyttää laitteen nimeä, muuten erotustapaa.
- Erikoislupaa (tulityö, säiliötyö, kaivuutyö) ei tehdä ilman työlupaa. Ne ovat työluvan lisäosia, jotka avautuvat "Korkean riskin työt" -rastista ja käyttävät työluvan tietoja. Lomakkeiden rivit: `server/permit-forms.js`. Rivien ei tarvitse vastata paperilomakkeita sanasta sanaan.
- Digitaalinen lupa on paperia lyhyempi: lisäosat ja lisätietokentät avautuvat vasta rastista, tuloste näyttää vain valitut ja täytetyt osiot.
- Tuloste saa olla oman näköinen (A4), mutta se tarvitaan: kaikilla työntekijöillä ei ole älypuhelinta.
- Allekirjoitus: kuittaus omalla nimellä riittää. Piirretty allekirjoitus on asiakkaan asetus.
- Kuittaukset: työnjohtajan kuittaus kattaa ryhmän, työntekijän kuittaus vain hänet itsensä.
- Työkohteen vaaranarviointi ja sähkötyön vaaranarviointi ovat LMRA:ita: jokainen työntekijä tekee omansa ennen työn aloitusta. Sähkötyön LMRA vain sähköalan ammattilaisille.
- Tulityöluvasta ei lähetetä sähköpostia valvontaan. Todisteena on muuttumaton loki ja suojelun lukuoikeus.
- Luvan, NET-tilan ja laitoksen näkymissä on "← Takaisin" (`backBtn`), joka palaa sinne, mistä tultiin.
- Kaksi näkymätilaa: tablettitila (sivupalkki, yksi näkymä) ja työpöytätila (ikkunat ja tehtäväpalkki, `renderDesktop`). Jokainen ikkuna on sama sovellus iframessa (`?win=N`), irrotettu ikkuna `?pop=1`. Oletus: työpöytä, jos näyttö on vähintään 1200 px leveä ja käytössä on hiiri; valinta tallentuu selaimeen (`uiMode`). Tapahtumavirta on vain pääsivulla, ja se välittää tapahtumat ikkunoille.
- PI-kaavio avautuu katselunäkymään (`#/file/:id`), jossa kohdan voi rajata omaksi kuvakseen ja liittää NET-listaan. Kuvakaappauksen voi liittää Ctrl+V:llä NET-listan, laitteen ja tiedostojen sivuilla.

## Avoimet kysymykset (kysy Villeltä, älä päätä itse)
1. Vaihdetaanko "urakoitsija" sanaksi "työnsuorittaja" kaikkialla?
2. Ville ehdotti sivun "Laitokset ja konekanta" nimeksi "Osastot". Ei toteutettu, koska sovelluksessa on jo erillinen osastotoiminto.
3. Vaaditaanko erotuskohdalle aina joko laite tai nimi? Nyt molemmat voi jättää tyhjäksi, jolloin lukitsija näkee vain erotustavan.
