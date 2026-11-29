{
  const { document } = globalThis;
  const entry = document.currentScript.dataset.appEntry;
  const preload = document.querySelector('[data-app-styles]');
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.crossOrigin = preload.crossOrigin;
  stylesheet.href = preload.href;
  stylesheet.addEventListener('load', () => {
    document.querySelector('[data-start-page-styles]').remove();
    void import(entry);
  }, { once: true });
  preload.after(stylesheet);
}
