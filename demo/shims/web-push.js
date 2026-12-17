// Push-ilmoitukset eivät toimi demossa; ilmoitukset näkyvät sovelluksen sisällä
module.exports = {
  generateVAPIDKeys: () => ({ publicKey: 'demo', privateKey: 'demo' }),
  setVapidDetails() {},
  sendNotification: async () => {},
};
