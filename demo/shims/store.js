// Yhteinen tila: sql.js-tietokanta, jonka demo-käynnistys luo ennen palvelinkoodin latausta
const S = { SQL: null, bytes: null, db: null, onWrite: () => {} };
module.exports = S;
