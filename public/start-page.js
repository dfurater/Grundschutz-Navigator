{
  const { document, location } = globalThis;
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
  stylesheet.addEventListener('error', () => {
    const recovery = document.createElement('p');
    recovery.className = 'catalog-prose-text mt-3';
    recovery.textContent = 'Die Seite konnte nicht vollständig geladen werden. ';

    const retry = document.createElement('a');
    retry.className = 'catalog-prose-link';
    retry.href = location.href;
    retry.textContent = 'Erneut laden';
    retry.addEventListener('click', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      location.reload();
    });
    recovery.append(retry);
    document.querySelector('.home-introduction').after(recovery);
  }, { once: true });
  preload.after(stylesheet);
}
