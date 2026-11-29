import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { transform } from 'lightningcss';

/** Verwendet nur Klassen, die das statische HTML tatsächlich mitbringt. */
function extractStartPageStyles(css, document) {
  const classes = new Set([...document.querySelectorAll('[class]')].flatMap((element) => [...element.classList]));
  const unusedSymbols = new Set();
  transform({
    code: css,
    visitor: {
      Selector(selector) {
        for (const part of selector) {
          if (part.type === 'class' && !classes.has(part.name)) unusedSymbols.add(part.name);
        }
      },
    },
  });
  return transform({ code: css, unusedSymbols: [...unusedSymbols], minify: true }).code.toString();
}

/** Ändert ausschließlich die bereits vorgerenderte Startseite. */
export function writeStartPageStyles(outDir, base) {
  const indexPath = join(outDir, 'index.html');
  const html = readFileSync(indexPath, 'utf8');
  const { JSDOM } = createRequire(import.meta.url)('jsdom');
  const { window } = new JSDOM(html);
  try {
    const styles = [...html.matchAll(/<link rel="stylesheet" crossorigin href="([^"]+)">/g)];
    const modules = [...html.matchAll(/<script type="module" crossorigin src="([^"]+)"><\/script>/g)];
    if (styles.length !== 1 || modules.length !== 1) {
      throw new Error('Startseite erwartet genau ein Vite-Stylesheet und einen Vite-Einstieg');
    }
    const assetPrefix = `${base}assets/`;
    const [[stylesheet, cssUrl]] = styles;
    const [[module, entryUrl]] = modules;
    const cssFile = cssUrl.slice(assetPrefix.length);
    if (!cssUrl.startsWith(assetPrefix) || !/^[-\w]+\.css$/.test(cssFile) || !entryUrl.startsWith(assetPrefix)
        || !/^[-\w]+\.js$/.test(entryUrl.slice(assetPrefix.length))) {
      throw new Error('Startseiten-Assets liegen außerhalb der Vite-Deployment-Basis');
    }
    const criticalCss = extractStartPageStyles(readFileSync(join(outDir, 'assets', cssFile)), window.document);
    if (!criticalCss || /<\/style/i.test(criticalCss)) {
      throw new Error('Startseiten-CSS kann nicht als Inline-Stylesheet ausgeliefert werden');
    }
    const preload = stylesheet.replace('rel="stylesheet"', 'rel="preload" as="style" data-app-styles');
    const entry = `<link rel="modulepreload" crossorigin href="${entryUrl}">`;
    const bootstrap = `<script defer src="${base}start-page.js" data-app-entry="${entryUrl}"></script>`;
    writeFileSync(indexPath, html
      .replace(stylesheet, () => `${preload}\n    <style data-start-page-styles>${criticalCss}</style>\n    ${bootstrap}`)
      .replace(module, () => entry));
  } finally {
    window.close();
  }
}
