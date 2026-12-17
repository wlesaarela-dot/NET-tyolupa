// Työluvan lomake: pääkaavake (työkohteen vaaranarviointi ja työlupa) ja sen lisäosat
// (tulityö, säiliötyö, kaivuutyö).
//
// LMRA (Last Minute Risk Assessment) ei ole luvan osa: jokainen työntekijä tekee oman arvionsa
// ennen työn aloitusta. Sähkötyön LMRA on oma lomakkeensa sähköalan ammattilaisille.
// Niiden rivit ovat alla (LMRA), käyttöliittymä tulee seuraavassa vaiheessa.
//
// Erikoislupaa ei tehdä ilman työlupaa: lisäosa avautuu työluvan "Korkean riskin työt" -rastista,
// perii työluvalta työkohteen, tekijät, ajat ja työnumeron eikä kysy niitä uudelleen.
// Rivit perustuvat tehtaan nykyisiin paperilomakkeisiin, mutta niitä saa muokata vapaasti.
//
// Vastaukset tallentuvat työluvan checklist-kenttään muodossa
//   { v: 2, f: { 'osio.rivi': arvo, 'osio.rivi.note': teksti, 'osio._other': teksti } }
// Vanhat luvat (ilman v: 2) näytetään entisellä tarkistuslistalla.
//
// Osion tyypit (kind):
//   choice  jokaiseen riviin valitaan yksi vaihtoehdoista (choices); noteOn = vaihtoehto, jolla rivi saa lisätietokentän;
//           flag = vaihtoehto, jonka rivit näytetään tulosteessa (muut tiivistetään yhdeksi riviksi)
//   check   rastit; other = vapaa "Muut"-kenttä; rivin { detail: 'kehote' } avaa lisätietokentän vasta, kun rivi rastitetaan
//   resp    rasti ja vastuutaho (RESP) jokaiselle riville
//   fields  tekstikentät; rivin kolmas alkio { required, type: 'number', min }
// required: true = kaikkiin riveihin on vastattava ennen myöntämistä (choice / fields).
// quick: vaihtoehto, jonka "Merkitse loput" -painike asettaa vastaamattomille riveille.
// showIf: ['osio.rivi', 'arvo'] = osio näytetään (ja tarkistetaan) vain, kun toisen rivin vastaus on tämä.
// Digitaalinen lupa on paperia lyhyempi: lisäosat ja lisätietokentät ovat piilossa, kunnes niitä tarvitaan.

const RISK = [['no', 'Ei'], ['yes', 'Kyllä']];
const YESNO = [['yes', 'Kyllä'], ['no', 'Ei']];
const RESP = [['production', 'Tuotanto'], ['customer', 'Kunnossapidon tilaaja'], ['contractor', 'Urakoitsija']];

const BASE = {
  key: 'base',
  label: 'Työkohteen vaaranarviointi ja työlupa',
  sections: [
    { key: 'info', title: 'Työkohteen tarkenteet', kind: 'fields', items: [
      ['level', 'Taso / kerros'], ['door', 'Lähin ovi'], ['pillar', 'Pilari nro'],
      ['supervisor', 'Työnsuorittajien esimies / yhteyshenkilö ja puhelin'],
      ['daily', 'Lupa voimassa päivittäin klo (esim. 7–15.30)'],
    ] },
    { key: 'a', title: 'A. Vaaralliset työkohteen vahinkotoiminnot', kind: 'choice', choices: RISK, noteOn: 'yes', required: true, quick: 'no',
      hint: 'Jos jokin energiaan liittyvä riski on olemassa, työkohde saatetaan NET-tilaan.', items: [
        ['elec_start', 'Koneen/laitteen sähköinen vahinkokäynnistyminen'],
        ['mech', 'Koneen/laitteen mekaaninen liike, mm. potentiaalienergia'],
        ['valve', 'Venttiilin vahinkotoiminto'],
        ['hydraulic', 'Hydrauliikkatyöt'],
        ['pneumatic', 'Pneumatiikkatyöt'],
        ['tank', 'Säiliötyöt'],
        ['dismantle', 'Prosessin osan, laitteen tai järjestelmän purkutyöt'],
        ['fire', 'Palo- ja/tai räjähdysvaara, Ex-tila'],
        ['oxygen', 'Hapettomat olosuhteet, hukkumis- tai uppoamisvaara'],
        ['hazmat', 'Vaarallinen aine (myrkylliset, lämpötila, määrä, paine)'],
        ['env', 'Ympäristövahinko'],
      ] },
    { key: 'b', title: 'B. Työympäristö ja haitalliset kuormitustekijät', kind: 'choice', choices: RISK, noteOn: 'yes', required: true, quick: 'no', items: [
      ['lifting', 'Haalaustyöt, raskaat nostot'],
      ['traffic', 'Trukki- yms. sisäinen liikenne'],
      ['access', 'Portaat, pääsytiet'],
      ['platform', 'Työtasojen kunto, tarve telineille, henkilönostot'],
      ['fall', 'Työt, joissa on putoamisvaara'],
      ['falling', 'Kappaleiden putoaminen'],
      ['waste', 'Purku- ym. jätteiden käsittely ja poisto'],
      ['ergo', 'Työasennot, työn raskaus'],
      ['physical', 'Valaistus, melu, lämpötila, tärinä yms.'],
      ['radiation', 'Säteily'],
      ['shock', 'Sähköiskun tai valokaaren vaara'],
    ] },
    { key: 'c', title: 'C. Käytettävät henkilösuojaimet', kind: 'check', other: 'Tarkennus / muut suojaimet', items: [
      ['helmet', 'Suojakypärä'], ['glasses', 'Suojalasit'], ['visor', 'Kasvosuojain / visiiri'], ['ear', 'Kuulonsuojain'],
      ['gloves', 'Suojakäsineet'], ['shoes', 'Turvajalkineet'], ['chem', 'Kemikaalisuojavaatetus'], ['gas', 'Monikaasumittari'],
      ['resp', 'Hengityssuojain'], ['air', 'Paineilmalaite'], ['harness', 'Valjaat'],
    ] },
    { key: 'd', title: 'D. Vahinkoon varautuminen (käyty läpi kohteessa)', kind: 'check', items: [
      ['firstaid', 'Lähimmät EA-välineet'], ['shower', 'Hätäsuihku ja silmien huuhtelu'],
      ['extinguisher', 'Lähin alkusammutin ja paloilmoitinpainike'],
      ['exit', 'Hätäpoistumisreitti kokoontumispaikalle ja kaasusuojapaikkaan'],
      ['emergency', 'Hätänumero 112 ja lähimmän oven numero'],
    ] },
    { key: 'prep', title: 'Työkohteen valmistelu', kind: 'check', items: [['washed', 'Työkohde pesty'], ['cleaned', 'Työkohde siivottu'], ['locked', 'Työkohde lukittu']] },
    { key: 'hr', title: 'Korkean riskin työt', kind: 'check', other: 'Muu erikoistyö, mikä',
      hint: 'Rasti avaa lisäosan tähän lupaan. Lisäosa käyttää työluvan tietoja, eikä erillistä lupaa tarvita.', items: [
        ['hot', 'Tulityö', { addon: 'hot' }],
        ['tank', 'Säiliötyö', { addon: 'tank' }],
        ['excavation', 'Kaivuutyö', { addon: 'excavation' }],
        ['electrical', 'Korkean riskin sähkötyö', { detail: 'Työnaikainen sähköturvallisuuden valvoja. Tekijät tekevät sähkötyön LMRA:n.' }],
        ['lift', 'Nostotyö', { detail: 'Nostosuunnitelma, nostolaite ja nostojen johtaja' }],
        ['ex', 'Työ Ex-tilassa', { detail: 'Tilaluokka, räjähdyssuojausasiakirjan turvatoimet, kaasumittaus' }],
        ['height', 'Korkealla tehtävä työ', { detail: 'Putoamissuojaus, telineet tai henkilönostin' }],
        ['pressure', 'Painelaitetyö', { detail: 'Painelaite, paine ja paineen poisto' }],
        ['pwash', 'Painepesutyö', { detail: 'Painepesulaite, paine ja suojaimet' }],
        ['chemical', 'Vaarallista kemikaalia koskeva työ', { detail: 'Kemikaali ja käyttöturvallisuustiedote' }],
        ['demolition', 'Purkutyö', { detail: 'Purettava kohde, haitta-aineet (esim. asbesti) selvitetty' }],
      ] },
  ],
};

const ADDONS = {
  hot: {
    label: 'Tulityö', icon: '🔥', maxWorkdays: 7,
    sections: [
      { key: 'h_pre', title: 'Tulityön lähtötiedot', kind: 'check', items: [
        ['card', 'Tulityöntekijöiden tulityökortin voimassaolo on varmistettu'],
        ['alt', 'Korvaavien työmenetelmien arviointi on toteutettu'],
        ['inspected', 'Tulityökohde on tarkastettu paikan päällä luvanmyöntäjän ja tulityönvalvojan toimesta'],
        ['product', 'Tulityön aiheuttama tuoteturvallisuusriski on arvioitu'],
        ['atex', 'Työkohde sijaitsee ATEX-tilassa', { detail: 'Räjähdyssuojausasiakirjan turvatoimet' }],
      ] },
      { key: 'h_haz', title: 'Vaarojen selvitys ja arviointi', kind: 'choice', required: true, quick: 'none', flag: 'need',
        choices: [['need', 'Turvatoimia tarvitaan'], ['none', 'Vaaraa ei esiinny']], other: 'Muut vaaratekijät', items: [
          ['dust', 'Tulityöpaikalla on syttyvää pölyä, hienojakoista ainetta, syttyviä roskia tai materiaaleja'],
          ['structures', 'Tulityöpaikan kiinteät rakenteet ovat herkästi syttyviä'],
          ['cables', 'Tulityöpaikalla on kaapeleita tai kaapelihyllyjä'],
          ['openings', 'Rakenteissa on aukkoja tai läpivientejä, joiden kautta kipinät ja roiskeet voivat levitä'],
          ['grinding', 'Tulityönä on laikkaleikkaus tai hionta, jolloin kipinät aiheuttavat vaaraa laajalla alueella'],
          ['conduct', 'Tulityössä syntyvää lämpöä voi johtua seinä-, lattia- tai kattorakenteisiin'],
          ['gas', 'Tulityöpaikalla on tai sinne voi muodostua syttyviä kaasu- tai pölyilmaseoksia'],
          ['gasweld', 'Kaasuhitsauslaitteet ja niiden sijoitus'],
        ] },
      { key: 'h_method', title: 'Työmenetelmät', kind: 'check', items: [
        ['arc', 'Sähköhitsaus'], ['gasweld', 'Kaasuhitsaus'], ['heating', 'Lämmitys'], ['grinding', 'Laikkaleikkaus'],
        ['plasma', 'Plasmaleikkaus'], ['torch', 'Polttoleikkaus'], ['roofing', 'Katto- ja vedeneristystyö'], ['hotair', 'Kuumapuhallus'],
        ['diamond', 'Timanttileikkaus / poraus'], ['blasting', 'Räjäytystyö'], ['hotairgun', 'Kuumailmapuhallus'],
      ] },
      { key: 'h_safety', title: 'Turvatoimet ja kuka ne tekee', kind: 'resp', other: 'Muut turvatoimenpiteet', items: [
        ['clean', 'Työpaikan ja sen ympäristön puhdistus'], ['cover', 'Palavien rakenteiden suojaus'],
        ['water', 'Ympäristön kastelu'], ['shield', 'Erillinen suojarakenne'],
        ['openings', 'Seinien, katon ja lattian aukkojen ja läpivientien peittäminen ja suojaus'],
        ['cables', 'Kaapelien suojaus'], ['blankets', 'Suojapeitteiden hankinta ja asentaminen'],
        ['adjacent', 'Viereisten tilojen tarkastus- ja suojaustoimet'], ['gastight', 'Kaasupitoisuuden mittaus'],
        ['vent', 'Työkohteen tuuletus'], ['roofing', 'Katto- ja vedeneristystöissä tarvittavat raivausvälineet'],
        ['under', 'Vesikaton alapuolisten tilojen tai onteloiden tarkastus'],
        ['remove', 'Työn aikana syntyvä syttyvä materiaali on poistettava'],
      ] },
      { key: 'h_alarm', title: 'Paloilmoitin', kind: 'check', items: [
        ['off', 'Paloilmoitin tai sammutuslaitteisto kytketään irti', { detail: 'Laitteiston hoitaja ja puhelin (ilmoitus irti- ja takaisinkytkennästä)' }],
      ] },
      { key: 'h_ext', title: 'Sammutuskalusto', kind: 'check', other: 'Erityissammutuskalusto',
        hint: 'Tilapäisellä tulityöpaikalla vähintään kaksi 43A 183B C -sammutinta tai pikapaloposti. Sähkö-, kaapeli- ja ATK-tiloissa lisäksi CO₂-sammutin.', items: [
          ['base', 'Vähimmäiskalusto on paikalla'], ['powder', 'Lisäksi jauhesammutin', { detail: 'Määrä, kpl' }], ['co2', 'Lisäksi CO₂-sammutin', { detail: 'Määrä, kpl' }],
          ['bucket', 'Sankoruisku'], ['blanket', 'Sammutuspeite'], ['hydrant', 'Pikapaloposti'],
          ['hosep', 'Paineellinen paloletku'], ['hosen', 'Paineeton paloletku'],
        ] },
      { key: 'h_watch', title: 'Tulitöiden vartiointi', kind: 'fields', required: true, items: [
        ['during', 'Vartija työn ja taukojen aikana: nimi ja puhelin'],
        ['after_hours', 'Jälkivartiointi tunteina (vähintään 1)', { type: 'number', min: 1 }],
        ['after', 'Jälkivartija: nimi ja puhelin'],
        ['supervisor', 'Tulityönvalvoja'],
      ] },
    ],
  },
  tank: {
    label: 'Säiliötyö', icon: '🛢',
    sections: [
      { key: 't_info', title: 'Säiliön tiedot', kind: 'fields', required: true, items: [
        ['content', 'Säiliön sisältö'], ['control', 'Säiliön ohjauspaikka ja puhelin'], ['watcher', 'Työn valvoja'],
        ['instruction', 'Säiliötyöohje (liitteen tunniste, valinnainen)', { required: false }],
      ] },
      { key: 't_before', title: 'Työtä edeltävät toimenpiteet', kind: 'check', items: [
        ['sweep', 'Ympäristö puhdistettu: lakaistu'], ['rinse_env', 'Ympäristö puhdistettu: huuhdeltu vedellä'],
        ['blind', 'Putkisto sokeoitu'], ['valves_marked', 'Venttiilit suljettu ja merkitty'], ['valves_locked', 'Venttiilit lukittu auki/kiinni'],
        ['empty_water', 'Tyhjennys ja huuhtelu vedellä'], ['empty_air', 'Tyhjennys ja huuhtelu ilmalla (puhallin/ejektori)'],
        ['empty_steam', 'Tyhjennys ja huuhtelu höyryllä'], ['empty_n2', 'Tyhjennys ja huuhtelu typellä'],
        ['switch', 'Vahinkokäynnistyksen esto: turvakytkimen lukitus'], ['fuses', 'Vahinkokäynnistyksen esto: sulakkeiden poisto'],
        ['signs', '"Miehiä työssä" -kilvet asetettu'], ['test', 'Varmistuskokeilu tehty'],
        ['firewatch', 'Tulitöiden palovartiointi järjestetty'], ['radiation', 'Radioaktiiviset säteilijät erotettu'],
        ['shower', 'Hätäsuihkujen sijainti selvitetty'], ['emissions', 'Satunnaispäästöt huomioitu'],
        ['sds', 'Käyttöturvallisuustiedote käyty läpi'],
      ] },
      { key: 't_meas', title: 'Pitoisuusmittaukset ja arvot', kind: 'fields', hint: 'Kirjaa mitattu arvo. Jätä tyhjäksi, jos ainetta ei mitata.', items: [
        ['h2s', 'Rikkivety (H₂S)'], ['o2', 'Happi (O₂), tavoite 21 %'], ['solvent', 'Liuotinhöyryt'], ['ng', 'Maakaasu'],
        ['h2', 'Vety (H₂)'], ['cl2', 'Kloori (Cl₂)'], ['meoh', 'Metanoli (CH₃OH)'],
      ] },
      { key: 't_during', title: 'Työnaikaiset toimenpiteet', kind: 'check', items: [
        ['fan', 'Korvausilma: puhallin/ejektori'], ['natural', 'Korvausilma: luonnollinen tuuletus'],
        ['lv', 'Valaistus: pienoisjännite muuntajalla'], ['exlight', 'Valaistus: Ex-suojattu'],
        ['insulated', 'Työvälineet: suojaeristetty'], ['transformer', 'Työvälineet: suojaerotusmuuntaja'],
        ['pneumatic', 'Työvälineet: paineilmakäyttöinen'], ['extools', 'Työvälineet: Ex-suojattu'], ['nospark', 'Kipinöimättömät työkalut'],
        ['resp', 'Hengityksensuojain (pöly/kaasu)'], ['fresh', 'Raitisilmahengityslaite'], ['airline', 'Paineilmahengityslaite'],
        ['gloves', 'Suojakäsineet'], ['shoes', 'Suojajalkineet'], ['suit', 'Suojapuku'], ['harness', 'Turvavaljaat ja turvaköysi'],
        ['guard', 'Henkilövarmistus: varmistushenkilö ulkopuolella koko työn ajan'],
        ['meas_all', 'Pitoisuusmittaus koko työn ajan'], ['o2_all', 'Happimittari koko työn ajan'], ['h2s_all', 'Rikkivetymittari koko työn ajan'],
        ['ext', 'Sammuttimet'], ['temp_pipes', 'Väliaikaiset putkiyhteydet (esim. biosidi)'],
      ] },
      { key: 't_after', title: 'Työn jälkeiset toimenpiteet', kind: 'check', hint: 'Tehdään ennen kuin työ kuitataan valmiiksi.', items: [
        ['clean', 'Työpaikan puhdistaminen'], ['reconnect', 'Säiliön putkiston yhdistäminen'],
        ['unlock', 'Vahinkokäynnistyksen estotoimien purkaminen'], ['notify', 'Ilmoitukset työn valmistumisesta'],
      ] },
    ],
  },
  excavation: {
    label: 'Kaivuutyö', icon: '⛏',
    sections: [
      { key: 'x_map', title: 'Maanalaiset kaapelit ja putket', kind: 'fields', required: true,
        hint: 'Kaivu kaapeliin tai putkeen voi pysäyttää koko tehtaan. Kaivuuta ei aloiteta ennen kartoitusta.', items: [
          ['maps', 'Kaapeli- ja putkikartat tarkistettu: kartan tunniste ja kuka tarkisti'],
          ['marked', 'Kaapelinäyttö maastossa: kuka merkitsi ja milloin'],
        ] },
      { key: 'x', title: 'Kaivuutyön tarkistukset', kind: 'check', items: [
        ['shoring', 'Kaivannon tuenta / luiskaus suunniteltu'],
        ['barriers', 'Kaivanto aidattu ja merkitty'], ['traffic', 'Liikennejärjestelyt sovittu'], ['soil', 'Maaperän pilaantuneisuus selvitetty'],
      ] },
    ],
  },
};

// Työntekijän oma viime hetken vaaranarviointi (LMRA). Seuraava vaihe: täytetään puhelimella ennen työn aloitusta.
const LMRA = {
  general: {
    label: 'Työkohteen vaaranarviointi (LMRA)', icon: '🛑',
    sections: [
      { key: 'l_risk', title: 'NET-tila ja vaaralliset vahinkotoiminnot', kind: 'choice', choices: RISK, noteOn: 'yes', required: true, quick: 'no', items: [
        ['elec_start', 'Koneen/laitteen sähköinen vahinkokäynnistyminen'], ['mech', 'Koneen/laitteen mekaaninen liike, mm. potentiaalienergia'],
        ['valve', 'Venttiilin vahinkotoiminto'], ['hydraulic', 'Hydrauliikkatyöt'], ['pneumatic', 'Pneumatiikkatyöt'], ['tank', 'Säiliötyöt'],
        ['dismantle', 'Prosessin osan, laitteen tai järjestelmän purkutyöt'], ['fire', 'Palo- ja/tai räjähdysvaara'],
        ['oxygen', 'Hapettomat olosuhteet, hukkumis- tai uppoamisvaara'], ['hazmat', 'Vaarallinen aine (myrkylliset, lämpötila, määrä, paine)'],
      ] },
      { key: 'l_env', title: 'Työympäristö ja haitalliset kuormitustekijät', kind: 'choice', choices: RISK, noteOn: 'yes', required: true, quick: 'no', items: [
        ['lifting', 'Haalaustyöt, raskaat nostot'], ['traffic', 'Trukki- ym. sisäinen liikenne'], ['access', 'Portaat, pääsytiet'],
        ['platform', 'Työtasojen kunto, tarve telineille, henkilönostot'], ['fall', 'Putoamisvaaralliset työt'], ['falling', 'Kappaleiden putoaminen'],
        ['waste', 'Purku- ym. jätteiden käsittely ja poisto'], ['ergo', 'Työasennot, työn raskaus'],
        ['physical', 'Valaistus, melu, lämpötila, säteily, tärinä ym.'], ['shock', 'Sähköiskun vaara'],
        ['others', 'Muita työskentelee lähellä tai yläpuolella'], ['changed', 'Jokin on muuttunut edellisestä kerrasta'],
      ] },
      { key: 'l_ppe', title: 'Käytettävät henkilösuojaimet', kind: 'check', other: 'Muut', items: [
        ['helmet', 'Kypärä'], ['shoes', 'Turvajalkineet, kumisaappaat'], ['glasses', 'Suojalasit'], ['face', 'Kasvosuojain'], ['gloves', 'Suojakäsineet'],
        ['chem', 'Kemikaalisuojavaatetus'], ['harness', 'Turvavyö / valjaat'], ['resp', 'Hengityssuojain'], ['air', 'Paineilmalaitteet'],
        ['ear', 'Kuulonsuojain'], ['weld', 'Hitsauskypärämaski'],
      ] },
      { key: 'l_site', title: 'Kerrattu työkohteessa', kind: 'check', other: 'Muut', items: [
        ['firstaid', 'Lähimmät ensiapuvälineet'], ['shower', 'Lähin hätäsuihku ja silmienhuuhtelupaikka'],
        ['exit', 'Hätäpoistuminen kokoontumispaikalle ja kaasusuojapaikkaan'], ['emergency', 'Hätäilmoitusnumero 112'],
      ] },
      { key: 'l_extra', title: 'Muita turvallisuustoimenpiteitä', kind: 'fields', items: [['text', 'Kirjoita tarvittaessa']] },
      { key: 'l_done', title: 'Työn valmistuttua', kind: 'check', items: [
        ['particles', 'Varmistettu, ettei lopputuotteeseen pääse vieraita irtopartikkeleita eikä kunnossapitokemikaaleja'], ['cleaned', 'Työkohde on siivottu'],
      ] },
    ],
  },
  electrical: {
    label: 'Sähkötyön vaaranarviointi (LMRA)', icon: '⚡', professionalsOnly: true,
    sections: [
      { key: 'e_info', title: 'Sähkötyön vastuuhenkilö', kind: 'fields', required: true, items: [['watcher', 'Työnaikainen sähköturvallisuuden valvoja']] },
      { key: 'e_eval', title: 'Työn arviointi', kind: 'choice', choices: YESNO, required: true, quick: 'no',
        hint: 'Työ tehdään aina niin, että koko työalue on jännitteetön. Jos jännitteisiin osiin voi koskettaa, ne suojataan tai käytetään henkilökohtaisia suojavarusteita.', items: [
          ['dead', 'Koko keskus / laite saadaan jännitteettömäksi'],
          ['distance', 'Työ on mahdollista tehdä riittävän kaukana jännitteisistä osista'],
          ['shock', 'Työssä on sähköiskun vaara, se poistetaan suojauksilla'],
          ['arc', 'Työssä on valokaaren vaara, se poistetaan suojauksilla'],
          ['structure', 'Laitteiston rakenne selvitetty, työ ja työkalut eivät aiheuta maa- tai oikosulun vaaraa'],
          ['emergency', 'Sähköjen katkaisu työkohteesta, keskuksesta tai kojeistosta on varmistettu ennakkoon hätätilannetta varten'],
        ] },
      { key: 'e_kind', title: 'Työn laadun valinta', kind: 'choice', choices: YESNO, required: true, quick: 'no', items: [
        ['dead', 'Jännitteettömänä työskentely'], ['near', 'Työ jännitteisten osien läheisyydessä'], ['live', 'Jännitetyö'],
        ['routine', 'Vakiintunut toimenpide'], ['alone', 'Yksintyöskentely mahdollinen'],
      ] },
      { key: 'e_ppe', title: 'Työssä tarvittavat sähkötöiden henkilönsuojaimet', kind: 'choice', choices: YESNO, quick: 'no', items: [
        ['class2', 'Lisäsuojavaatetus valokaarivaarallisissa luokan 2 töissä (> 4 kA oikosulkuvirtaraja)'],
        ['helmet', 'Sähkömiehen kypärä-visiiri-kuulonsuojain-yhdistelmä (valokaarivaara)'],
        ['heatgloves', 'Kuumatyökäsineet (valokaarivaara)'], ['livegloves', 'Eristävät jännitetyökäsineet (sähköiskun vaara)'],
        ['mat', 'Eristävä matto tai eristävät jalkineet (sähköiskun vaara)'],
        ['tools', 'Työvälineet vastaavat työkohteen jännitetasoa ja ovat puhtaat, ehjät ja kuivat'],
        ['covers', 'Jännitteisten osien suojaamiseen tarvittavat suojaukset (sähköisesti ja mekaanisesti kestävät)'],
        ['fuse', 'Kahvasulakkeen vaihto suojatulla vaihtovälineellä tai kuumatyöhanskan kanssa'],
      ] },
      { key: 'e_dead', title: 'Jännitteettömäksi tekeminen', kind: 'choice', choices: YESNO, quick: 'no', showIf: ['e_kind.dead', 'yes'],
        hint: 'Erotus ja lukitus kirjataan työlupaan liitettyyn NET-tilaan.', items: [
          ['feeds', 'Kaikki syöttösuunnat tunnistettavissa piirustuksista, kaavioista ja merkinnöistä'],
          ['isolate', 'Kaikkien syöttöjen luotettava erotus ja lukitus (näkyvä avausväli, luotettava asennonosoitus)'],
          ['signs', 'Kaikki erotuskohdat on varustettu kilvellä ja asettajan henkilötiedoilla'],
          ['tester', 'Jännitteenkoettimen toimintakunto on todettu'],
          ['verified', 'Jännitteettömyys on todettu kaikista osista, joihin on tarkoitus koskea'],
          ['earthing', 'Kohde tarvitsee työmaadoituksen'],
          ['insulate', 'Työalueella olevat jännitteiset osat on eristettävä'],
          ['recheck', 'Edellä mainittujen asioiden tarkastus aina pienenkin työkatkon jälkeen'],
        ] },
      { key: 'e_routine', title: 'Vakiintunut toimenpide', kind: 'choice', choices: YESNO, quick: 'no', showIf: ['e_kind.routine', 'yes'],
        hint: 'Käyttötoimenpide, toiminnan tarkastus, testaus, mittaus, sulakkeen vaihto, työskentelysuojien asennus yms.', items: [
          ['tools', 'Käytettävät työvälineet, suojaimet ja mittalaitteet asianmukaisia'],
          ['livetools', 'Käytettävä jännitetyökäsineitä, koska vaara koskettaa jännitteisiä osia'],
          ['checked', 'Käytettävät käsineet / työvälineet tarkastettu'],
        ] },
      { key: 'e_live', title: 'Jännitetyö', kind: 'choice', choices: YESNO, quick: 'no', showIf: ['e_kind.live', 'yes'], items: [
        ['training', 'Jännitetyökoulutus voimassa (3 v)'], ['basic', 'Työ on pysyväisohjeella sallittu perustason jännitetyö'],
        ['case', 'Työhön tarvitaan työstä vastaavan tapauskohtainen arviointi'],
        ['demanding', 'Työ on vaativa jännitetyö, johon pitää olla kirjallinen sähkötöidenjohtajan lupa'],
        ['instr', 'Työssä noudatetaan jännitetyö- ja työkohtaista ohjetta'],
        ['separate', 'Työstä on erillinen ohjeistus, jonka mukaisesti työ tehdään'],
      ] },
    ],
  },
};

const isV2 = (cl) => !!cl && cl.v === 2;
const parse = (cl) => (typeof cl === 'string' ? JSON.parse(cl || '{}') : cl || {});

/** Lisäosat, jotka on valittu työluvan korkean riskin töistä. */
function addonsOf(checklist) {
  const cl = parse(checklist);
  if (!isV2(cl)) return [];
  const hr = BASE.sections.find((s) => s.key === 'hr');
  return hr.items.filter(([k, , o]) => o?.addon && cl.f?.[`hr.${k}`]).map(([, , o]) => o.addon);
}

/** Arkipäivät (ma–pe) aikavälillä, alku- ja loppupäivä mukaan lukien. */
function workdays(from, to) {
  const d = new Date(from); d.setHours(0, 0, 0, 0);
  const end = new Date(to);
  let n = 0;
  for (let i = 0; d <= end && i < 400; i++, d.setDate(d.getDate() + 1)) if (d.getDay() % 6) n++;
  return n;
}

/** Näytetäänkö osio (showIf-ehto täyttyy). */
const visible = (s, f) => !s.showIf || f[s.showIf[0]] === s.showIf[1];

const fieldRequired = (s, o) => (o && o.required !== undefined ? o.required : !!s.required);

/** Lomakkeen puutteet, jotka estävät työluvan myöntämisen. */
function blockers(permit) {
  const cl = parse(permit.checklist);
  if (!isV2(cl)) return [];
  const f = cl.f || {};
  const out = [];
  const check = (label, s) => {
    if (!visible(s, f)) return;
    if (s.kind === 'choice' && s.required) {
      const n = s.items.filter(([k]) => !f[`${s.key}.${k}`]).length;
      if (n) out.push(`${label}${s.title}: ${n} ${n === 1 ? 'kohta' : 'kohtaa'} vastaamatta`);
    }
    if (s.kind === 'fields') {
      for (const [k, l, o] of s.items) {
        const v = String(f[`${s.key}.${k}`] ?? '').trim();
        if (fieldRequired(s, o) && !v) out.push(`${label}${s.title}: "${l}" puuttuu`);
        else if (v && o?.type === 'number' && (isNaN(Number(v)) || (o.min !== undefined && Number(v) < o.min))) out.push(`${label}${l}: vähintään ${o.min}`);
      }
    }
  };
  BASE.sections.forEach((s) => check('', s));
  for (const a of addonsOf(cl)) {
    const def = ADDONS[a];
    def.sections.forEach((s) => check(`${def.label} – `, s));
    if (def.maxWorkdays && permit.valid_from && permit.valid_to && workdays(permit.valid_from, permit.valid_to) > def.maxWorkdays) {
      out.push(`${def.label}: lupa voi olla voimassa enintään ${def.maxWorkdays} työpäivää`);
    }
  }
  return out;
}

/** LMRA-lomakkeen puutteet (pakolliset osiot vastaamatta). */
function lmraBlockers(kind, form) {
  const def = LMRA[kind];
  if (!def) return ['Tuntematon LMRA'];
  const f = form || {};
  const out = [];
  for (const s of def.sections) {
    if (!visible(s, f)) continue;
    if (s.kind === 'choice' && s.required) {
      const n = s.items.filter(([k]) => !f[`${s.key}.${k}`]).length;
      if (n) out.push(`${s.title}: ${n} ${n === 1 ? 'kohta' : 'kohtaa'} vastaamatta`);
    }
    if (s.kind === 'fields' && s.required) for (const [k, l] of s.items) if (!String(f[`${s.key}.${k}`] ?? '').trim()) out.push(`${s.title}: "${l}" puuttuu`);
  }
  return out;
}

/** Lomakemäärittelyt käyttöliittymälle (/api/me). */
const catalog = () => ({ base: BASE, addons: ADDONS, resp: RESP, lmra: LMRA });

module.exports = { BASE, ADDONS, LMRA, RESP, addonsOf, blockers, lmraBlockers, workdays, catalog, isV2, visible };
