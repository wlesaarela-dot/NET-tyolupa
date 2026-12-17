// Ajetaan ennen kaikkea muuta: demokello (siirrettävä aika) ja teeman alustus
(() => {
  const RealDate = Date;
  let offset = 0;
  class DemoDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset); }
    static now() { return RealDate.now() + offset; }
  }
  window.Date = DemoDate;
  window.__demoTime = { offset: () => offset, set: (ms) => { offset = ms; } };
  let t = 'dark';
  try { t = localStorage.getItem('theme') || 'dark'; } catch {}
  document.documentElement.dataset.appTheme = t;
})();
