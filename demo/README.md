# Selaindemo

Rakentaa yhden HTML-tiedoston, jossa on **oikea käyttöliittymä** (`public/app.js`, `styles.css`, `board.html`)
ja **oikea palvelinkoodi** (`server/*.js`) ajettuna selaimessa. Tietokantana on sql.js (SQLite WebAssemblyna),
Express, multer, crypto ja web-push on korvattu pienillä selainversioilla (`shims/`). Esimerkkidata tulee
`server/seed.js`:stä ja `src/seed-extra.js`:stä, ja muutokset tallentuvat selaimen IndexedDB:hen.

```
cd demo
npm install
npm run build   # -> dist/index.html
```

Koska demo käyttää samaa koodia, säännöt (NET ennen lupaa, NET:iä ei pureta ennen kuittausta) toimivat
samoin kuin tuotannossa. Kun sovellus muuttuu, demo päivittyy ajamalla build uudelleen.

Demossa lisänä: pikakirjautuminen roolien välillä, demokello (vanhenemisvaroitukset) ja valvomonäyttö
samassa ikkunassa. Push-ilmoitukset eivät ole käytössä; ilmoitukset näkyvät sovelluksen sisällä.
