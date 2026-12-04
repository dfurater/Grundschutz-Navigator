# Architektur — Grundschutz++ Navigator

Überblick über die Software-Architektur der Anwendung.

## Überblick

Bei der Anwendung handelt es sich um eine **Client-Side Single-Page Application (SPA)** für das Durchsuchen, Filtern und Exportieren der BSI-Kataloge aus der Stand-der-Technik-Bibliothek, allen voran des Grundschutz++-Anwenderkatalogs (Katalogliste: `src/domain/sourceRegistry.mjs`). Die Anwendung wird vollständig im Browser ausgeführt und deployed auf GitHub Pages.

## Technologie-Stack

| Schicht | Technologie |
|---------|-------------|
| Framework | React 19 + TypeScript |
| Build-Tool | Vite 8 |
| Styling | Tailwind CSS v4 (via `@tailwindcss/vite` Plugin) |
| Routing | React Router v8 |
| Volltextsuche | FlexSearch |
| Scrollleisten | OverlayScrollbars (MIT) |
| Lokaler Dokumentenspeicher | Dexie 4.4.7 (exakter Produktionspin), IndexedDB `gspp-workspace` |
| Testing | Vitest + @testing-library/react + jsdom + Chromium-Browser-Lane; jsdom parst im Build zusätzlich die gebaute HTML-Auslieferung für den Titelvertrag |
| Deployment | GitHub Pages (via GitHub Actions) unter `https://gspp-navigator.furater.com/` |

## Gemeinsame technische Helfer

`src/domain/codeUnitOrder.mjs` liefert den locale-unabhängigen UTF-16-Code-Unit-Komparator für Profilauflösung, Fixtures und Node-Skripte. `scripts/upstream-artifacts.mjs` ordnet die Pfade des signierten Manifests nach Unicode-Codepoints. `src/domain/repositoryPath.mjs` kodiert Repository-Pfade segmentweise und erhält leere Segmente standardmäßig; `vocabulary.ts` und `vocabularyNamespaces.ts` entfernen sie mit `omitEmptySegments: true`. Beide `.mjs`-Module laufen ohne Vite und besitzen `.d.mts`-Typdeklarationen.

`scripts/contentHashes.mjs` berechnet SHA-256 über die übergebenen Text- oder Byte-Daten mit `node:crypto` und Git-Blob-IDs mit `sha1Bytes` aus `src/domain/sha1.mjs` über den Header `blob <Byteanzahl>\0` und die Inhaltsbytes. `src/domain/sha1.mjs` implementiert SHA-1 nach FIPS 180-4 synchron und ohne Plattformabhängigkeit; `src/domain/uuidV5.ts` leitet damit UUIDv5 ab. Die Prüfung zulässiger Ausgabepfade verwendet `isPathInsideRoot` aus `scripts/security-guards.mjs`. Vokabular-Links verwenden die URL-Builder `buildVocabularyIndexPath`, `buildVocabularyNamespacePath` und `buildVocabularyEntryPath` in `src/app/routes.ts`; Eintragswerte werden mit `encodeURIComponent` in den Query-Parameter `wert` geschrieben.

Die Testinfra verwendet `isJsonObject` aus `src/domain/jsonGuards.ts` und `deepFreeze` aus `src/test/oscalStructure.ts`. Deterministische Fixture-UUIDs entstehen in `src/test/fixtures/fixtureUuid.ts`. Die Tests der Kontrolldetailansicht bauen ihren Katalogzustand mit `src/test/fixtures/controlDetailState.ts`. `src/test/workflowFixtures.ts` enthält den Job-Block-Leser und den Repository-Builder mit Registrierung der temporären Verzeichnisse für den Cleanup der aufrufenden Suite. Der Job-Block-Leser wirft mit `requireJobsBlock: true` bei fehlendem `jobs`-Block einen Fehler. Browser-Tests beziehen den Vorfahren-Scrollhelfer `scrollerOf` aus `src/test/browser/mobileDrawerHarness.ts`.

## Gestaltungssystem

`src/index.css` ist die einzige Quelle der Gestaltungswerte. Der `@theme`-Block führt Farben, sechs Schriftgrößen (`text-2xs` 10px, `text-xs` 12px, `text-sm` 14px, `text-base` 16px, `text-lg` 18px, `text-xl` 20px), die Zeilenhöhe `--leading-title` (1.35, als Modifier `text-lg/title`), die Laufweiten `tracking-wide` und `tracking-wider`, die Radien `rounded`/`rounded-sm` (4px), `rounded-md` (6px), `rounded-lg` (8px), vier Schatten (`shadow-sm`, `shadow-overlay`, `shadow-footer`, `shadow-grip-start`/`shadow-grip-end`), die Bewegungswerte `--duration-*`/`--easing-*` sowie die Maße `touch` (44px) und `panel-head` (51px), die als Utilities wie `min-h-touch` oder `h-panel-head` nutzbar sind. Für Schriftgrößen, Laufweiten, Radien und Schatten setzt `@theme` den Tailwind-Namensraum mit `initial` zurück, ebenso `--drop-shadow-*`, `--inset-shadow-*` und `--text-shadow-*`; `text-2xl`, `rounded-xl`, `shadow-md` oder `drop-shadow-lg` erzeugen deshalb kein CSS.

Die Tokens `--color-document-draft-*` und `--color-document-valid-*` färben die Statuswörter „Entwurf“ und „Gültig“ lokaler Dokumente. Sie verweisen auf das SOLLTE- bzw. KANN-Tripel; die Töne der Integritätsanzeige (`--color-success*`, `--color-warning*`) tragen sie nicht, weil lokale Dokumente keinen Integritätsnachweis haben.

Die Kaskade in `src/index.css` hat die Ebenen `theme`, `base`, `components`, `utilities`, `vendor` (die per `@import … layer(vendor)` eingebundene CSS von OverlayScrollbars) und `app` (eigene Regeln außerhalb von Tailwinds Ebenen, etwa `.skip-link`, `.resize-handle`, `.animate-panel-in`). Die Reduced-Motion-Regel am Dateiende steht außerhalb jeder Ebene und setzt Übergänge und Animationen ohne `!important` auf 0.01ms; sie gewinnt gegen jede Ebene, aber nicht gegen Inline-Stile. Komponenten, die eine Transition als Inline-Stil setzen (`AppShell`, `CatalogDesktopSidebar`, `Tooltip`, `useBottomSheetDrag`), prüfen dafür `REDUCED_MOTION_QUERY` aus `src/hooks/breakpointQueries.ts` selbst. `src/test/browser/reducedMotion.browser.test.ts` belegt in Chromium mit emuliertem `prefers-reduced-motion`, dass Utility-, `app`- und `vendor`-Übergänge, die Panel-Einblendung und die Inline-Transition der Detailspalte stillstehen und ohne Emulation laufen.

Die ESLint-Regel `design-system/no-off-system-classes` (lokales Plugin in `eslint.config.js`) prüft jedes String- und Template-Literal in `src/features/**`, `src/app/**` und `src/components/**` außer Testdateien und meldet als Fehler:

| Befund | Beispiel |
| --- | --- |
| Beliebiger Wert oder Modifier, der kein reiner Tokenbezug `var(--…)` ist, außerhalb der Positivliste | `text-[13px]`, `text-lg/[1.35]`, `rounded-[calc(var(--radius-md)-2px)]` |
| Beliebige Eigenschaft ohne reinen Tokenwert; Verlauf, Hintergrundfilter oder Schatten auch mit Tokenwert | `[overflow-wrap:anywhere]`, `[backdrop-filter:blur(var(--…))]` |
| Schatten außerhalb des Vokabulars, auch `shadow` ohne Stufe, Schlagschatten-Filter, Innen- und Textschatten | `shadow-lg`, `drop-shadow-sm` |
| Radius über 8px | `rounded-2xl` |
| Schriftgröße über 20px | `text-2xl` |
| Verlauf oder Hintergrundfilter, auch mit Tokenwert | `bg-linear-to-r`, `bg-radial`, `backdrop-blur-[var(--…)]` |
| Deckkraft, auch als `[opacity:…]`, unter einer Variante, deren Name `hover` enthält | `hover:opacity-80`, `group-hover/card:opacity-50`, `[&:hover]:opacity-50`, `hover:[opacity:var(--…)]` |

Ein `!` vor oder hinter der Utility (`hover:!opacity-50`, `md:backdrop-blur-sm!`) ändert den Befund nicht; die Regel prüft die Utility ohne `!`. Jede Klasse der Form `[name:wert]` gilt als beliebige Eigenschaft, auch mit Ziffern im Namen (`[--color-effort-dot-1:#ff0000]`) und mit Modifier (`[color:red]/50`); ein `/[…]`- oder `/(…)`-Modifier dahinter muss ein reiner Tokenbezug sein. Ein Name ohne führendes `--` wird kleingeschrieben und ohne Herstellerpräfix geprüft, sodass `[-webkit-box-shadow:var(--…)]` und `[bOx-shadow:var(--…)]` als Schatten gelten.

Als reiner Tokenbezug gilt genau ein `var(--…)`, wahlweise mit Typhinweis (`length:`). Ein Fallback ist nur als Schlüsselwort (`auto`, `none`, `inherit`, `initial`, `unset`, `currentColor`, `transparent`, `0`) oder als weiterer Tokenbezug zulässig: `w-[var(--control-id-column,auto)]` und `text-[var(--a,var(--b))]` bestehen, `text-[var(--x,13px)]` ist ein Befund. Die Zerlegung von Varianten und Variablen-Kurzformen zählt Klammern und Doppelpunkte nur außerhalb zitierter Strings und Backslash-Escapes als Strukturzeichen. Die Variablen-Kurzformen `-(…)` und `/(…)` werden vor der Prüfung zu eckigen `var()`-Werten normalisiert, einschließlich Typhinweisen und verschachtelten Fallback-Funktionen: `text-(length:--missing,13px)` und `[color:var(--x)]/(--missing,0.3)` sind Befunde; `text-(length:--text-sm,var(--text-lg))` und `w-(--control-id-column,auto)` bestehen. Jeder `-[…]`- und `/[…]`-Abschnitt der normalisierten Klasse wird mit seinem eigenen Wert und Präfix geprüft, auch vor einem Skalenmodifier wie in `text-[13px]/6`. Eine Ausnahme gilt nur für diesen Abschnitt: `grid-cols-[auto_1fr]/[13px]` meldet den rohen Modifier. Die Positivliste erlaubt beliebige Werte nur für Spaltenvorlagen (`grid-cols-[…]`, `grid-rows-[…]`), Pseudo-Element-Inhalt (`content-['']`, `content-[attr(…)]`), Übergangslisten aus CSS-Eigenschaften (`transition-[rotate,color]`) sowie Höhen und Breiten in Viewport-Einheiten (`min-h-[50vh]`, `max-h-[calc(100dvh-8rem)]`). Ein Safe-Area-Bezug begründet für sich allein keine Ausnahme; die genannten Grid- und Viewport-Ausnahmen gelten auch für Werte mit `env(…)`. `src/index.css` definiert `pb-safe-detail` mit `calc(1rem + env(safe-area-inset-bottom, 0px))` und `pb-safe-selection` mit `calc(7rem + env(safe-area-inset-bottom, 0px))` als Tailwind-Utilities; `desktop:pb-4` überschreibt den Detailabstand am Desktop. `scrollbar-hidden` (`scrollbar-width: none`) blendet die Leiste waagerecht scrollender Auswahlzeilen aus. Der Inhalt von Varianten mit Klammern (`data-[…]:`, `@min-[…]:`) und Attributselektoren ohne Doppelpunkt wie `[inert]` gilt nicht als Gestaltungswert und wird nicht als Wert geprüft. `eslint.config.test.ts` belegt jeden Regelteil mit Positiv- und Negativfall; für Important-Formen, Hover-Varianten, die Namens- und Modifierformen beliebiger Eigenschaften, Variablen-Kurzformen sowie Safe-Area-Kombinationen aus Basiswert und Modifier übersetzt es jede Klasse zusätzlich mit `compile` aus `tailwindcss` gegen `src/index.css`, prüft das erzeugte CSS und lintet die Klasse als JSX-`className`. Was sich nicht maschinell prüfen lässt (Bedeutungs- und Auswahlregel für Farbe, ein rechtes Panel, Plex Mono für Kennungen, `tabular-nums`, keine Erklärprosa in Menüs), prüfen die Reviewer über die Regel `R25-gestaltungssystem` in `scripts/review-policy.rules.mjs`.

## Browser-Testlane

`npm run test` nutzt die Vitest-Projekte `node` für `**/*.test.ts` und `jsdom` für `**/*.test.tsx`. Eine `.test.ts`-Datei, die DOM-APIs benötigt, setzt `// @vitest-environment jsdom` in der ersten Zeile. Beide Projekte übernehmen die Ausschlüsse aus `vite.config.ts`, darunter `src/test/browser/**/*.browser.test.ts`.

`npm run test:browser` startet die getrennte Vitest-Browser-Lane aus `vitest.browser.config.ts` mit dem Playwright-Provider und Chromium. Jede Testdatei läuft in einem eigenen Test-iframe (`isolate: true`); `src/test/browser/iframePath+encoding.browser.test.ts` sichert ab, dass ein `+` im Testdateipfad die iframe-Zuordnung nicht bricht. Die Lane führt `ajv` in `optimizeDeps.include`, weil die Schemaprüfung das Paket erst zur Laufzeit importiert. Jeder Test bereinigt seine eigene IndexedDB-Datenbank, und der Egress-Guard setzt seinen Zustand vor jedem Test zurück.

| Abhängigkeit | Pin | Lizenz | Zweck |
| --- | --- | --- | --- |
| `vitest` + `@vitest/coverage-v8` + `@vitest/browser-playwright` | exakt, für alle drei identisch | MIT | Kompatible Test-, Coverage- und Provider-Basis für beide Vitest-Lanes |
| `playwright` | exakt | Apache-2.0 | Startet das gepinnte Chromium in CI und lokal |

`axe-core` (MPL-2.0, nur Entwicklungsabhängigkeit, exakt gepinnt, nicht Teil des ausgelieferten Bundles) liefert in der Browser-Lane die Regelprüfung `target-size`; die Lane führt es in `optimizeDeps.include`, damit Vite es nicht mitten im Lauf nachoptimiert. Die Versionen stehen in `package.json`, `package-lock.json` bindet sie samt Integritätshashes. Chromium ist an den gepinnten `playwright`-Stand gebunden: Der CI-Schritt lädt ausschließlich die Revision, die das `browsers.json` der von `playwright` aufgelösten `playwright-core`-Installation nennt; einen unversionierten Browser-Download gibt es nicht.

`src/test/browser/navigatorA11y.browser.test.ts` prüft die echte `AppShell` mit produktiver Routentabelle und Styles bei 390 und 1440 px. `a11yCatalogState.ts` stellt einen synthetischen Katalogzustand mit zwei Kontrollen und Vokabularregistry bereit; der Test verwendet die echte Suche und das echte `ControlDetail`. Vor jedem vollständigen Axe-Scan einschließlich Best-Practice-Regeln bestätigt er den gerenderten Zielinhalt und wartet auf die geladenen Schriften.

| Zustand | Nachweis vor dem Axe-Scan |
| --- | --- |
| Startseite | Produkttitel und Praktik des synthetischen Katalogs |
| Katalogansicht | Beide Kontrollen der gerenderten Liste |
| Suchergebnisse | Ein Treffer zur Anfrage `Zugriff` im aktiven Ergebniszweig |
| Control-Detail | Kontrollüberschrift, Anforderung und Umsetzungshinweise |
| Mobiles Filter-/Export-Sheet | Geöffneter benannter Dialog mit geprüftem Tab-Umlauf in `modalDialogs.browser.test.ts` |

`src/test/browser/axeAssertions.ts` prüft standardmäßig die Axe-Tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` und `wcag22aa` ohne Ausnahmen für einzelne Regeln. Die vollständigen Seitenzustände sowie die Sheet- und Tablet-Panel-Scans verwenden den Helper mit `scope: all` und allen standardmäßig aktiven Axe-Regeln. Jeder Verstoß erzeugt einen Fehler mit Zustandsname, Regel-ID, DOM-Ziel, HTML-Ausschnitt und Axe-Fehlerbeschreibung. `axeAssertions.browser.test.ts` bestätigt an einem absichtlich unbenannten Button, dass der Helper mit `button-name`, Zustand und Selektor ablehnt. Die Tests laufen über `npm run test:browser` im CI-Job `validate` mit dem Egress-Guard; Axe benötigt keinen externen Analysedienst.

Die Zustands-Scans prüfen die jeweils gerenderten DOM-Teilbäume einschließlich der Best-Practice-Regeln `landmark-contentinfo-is-top-level`, `landmark-unique` und `empty-table-header`. Die automatische Regelprüfung belegt keine vollständige WCAG-Konformität. Tastaturbedienung, logische Fokus- und Lesereihenfolge, sichtbarer Fokus, Fokus-Rückkehr sowie Screenreader-Ansagen und Verständlichkeit benötigen ergänzende manuelle Prüfungen; die Browser-Interaktionstests prüfen ausgewählte Tastatur-/Fokusverträge in Chromium. Native Screenreader und weitere Browser-/Gerätekombinationen laufen nicht in dieser Lane.

`TreeNav` trennt Kürzel, Titel und Zähler durch Textleerzeichen; das `aria-label` enthält dieselbe durch Leerzeichen getrennte Wortfolge. Die Desktop-Zustandsprüfungen erfassen diese Kombination mit der WCAG-Regel `label-content-name-mismatch`.

Ob der Vertrag nach einem Versions-Bump noch gilt, prüft `npm run verify-documented-versions` als Pflichtschritt im CI-Job `validate`. Der Guard verlangt exakte Pins in `package.json`, identische Pins für das Vitest-Trio, die zur `playwright`-Auflösung gehörende `playwright-core`-Version samt Chromium-Eintrag und einen Abschnitt ohne Versionsliteral. Er ist netzfrei und fail-closed: Eine nicht auffindbare Überschrift, Kopfzeile, Tabellenzeile oder Satzform lässt ihn ebenso fehlschlagen wie ein verletzter Vertragspunkt. Er ergänzt den PR-Dokumentationsvertrag aus `scripts/pr-documentation-contract.mjs`, der nur bei Änderungen unter `src/` greift und Dependency-PRs deshalb nicht erfasst.

Der Referenztest in `src/test/browser/indexedDb.browser.test.ts` legt eine IndexedDB-Datenbank an, schreibt und liest einen Datensatz, löscht die Datenbank und prüft anschließend ihre Abwesenheit über `indexedDB.databases()`. Ein durch eine noch offene Verbindung blockiertes `deleteDatabase()` wartet bis zu zwei Sekunden auf deren Schließen und lehnt danach mit einem erklärenden Fehler ab.

`src/test/browser/browserEgressDecision.ts` entscheidet als reine Funktion über HTTP(S)- und Service-Worker-Ereignisse. Der Playwright-Guard in `browserEgressGuard.ts` bricht fremde HTTP(S)-Requests vor Namens- oder Netzauflösung ab. Für WebSockets setzt der Guard im ausgeführten Vitest-Testframe eine `connect-src`-CSP, die nur den lokalen WebSocket-Host erlaubt und die ausgelöste Browser-Verletzung mit eigenem Zähler erfasst. Der HTTP-Zähler wird erst beim zugehörigen `ERR_BLOCKED_BY_CLIENT`-Ereignis erhöht, der WebSocket-Zähler erst bei der CSP-Verletzung. Bereits vorhandene oder neu registrierte Service Worker gelten ebenfalls als Verstoß.

Der WebSocket-Zustand liegt im `window` des aktuellen Testframes, weil die Browser-Commands ihn aus derselben Ausführungsumgebung lesen, die die CSP durchsetzt. Navigiert ein Test diesen Frame, entfernt der Browser die CSP mit dem Dokument. Der Guard registriert diese Navigation Node-seitig als Verstoß und installiert die CSP nicht still im Ziel-Dokument neu; der anschließende `afterEach` schlägt mit dem Egress-Marker fehl.

`npm run test:browser:egress-negative` startet zwei getrennte innere Browser-Läufe für absichtlich nicht abgewartete `fetch`- und `navigator.sendBeacon`-Requests. Beide Ziele werden aus `window.location` als Loopback-Origin mit abweichendem Port abgeleitet; bei Port 65535 wird auf 65534 ausgewichen. Der Guard bricht sie vor jeder Namens- oder Netzauflösung ab. Die Testkörper werfen nicht selbst und warten die Requests nicht ab; erst der immer aktive `afterEach` ruft `assertNoViolations` über den Browser-Command auf und erzeugt den Egress-Marker.

Jeder innere Lauf **muss** mit genau einem Marker fehlschlagen, der zum ausgewählten Fall, zur erwarteten HTTP-Methode und zum erwarteten Loopback-Pfad passt. Das Wrapper-Skript wird nur dann grün, wenn Vitests JSON-Report exakt diesen einen fehlgeschlagenen Test enthält. Eine falsche Methode, mehrere Marker, ein zusätzlicher Verstoß, ein unerwartet grüner Lauf, weitere Testfehler, Timeouts oder Runner-Signale lassen auch den Wrapper scheitern.

Die Hook-Grenze erfasst keine Browser-Aufgabe, die erst *nach* Ende des Tests einen Request startet. Dafür ist eine veränderte Testlaufzeit-Architektur erforderlich, kein Timeout.

`src/test/browser/visualRegression.browser.test.ts` vergleicht Katalogliste, Control-Detail, Filter (Desktop: Filterpanel mit aktivem Aufwandsfilter, Mobil: geöffnetes Filter-Sheet), Suchergebnisse, die Übersicht der Informationsverbünde und die Verbund-Übersicht mit Stationskarten bei 1440 × 900 und 390 × 844 px mit Referenzbildern `…-chromium-linux.png` unter `src/test/browser/__screenshots__/visualRegression.browser.test.ts/`. Für die Übersicht der Informationsverbünde und die Verbund-Übersicht wächst der Viewport vor der Aufnahme auf die Dokumenthöhe, weil Chromium ein Element-Bildschirmfoto nur innerhalb des Viewports malt; die mobilen Referenzen zeigen so die ganze Seite bis zum Footer. Die Ansichten rendern den synthetischen Katalog aus `a11yCatalogState.ts` mit den selbst gehosteten Schriften aus `public/fonts/`; Animationen sind für die Aufnahme abgeschaltet. Die Datei läuft nur, wenn `GSPP_VISUAL_REGRESSION=1` gesetzt ist (`provide` in `vitest.browser.config.ts`); in `npm run test:browser` bleibt sie übersprungen. `scripts/visual-regression.mjs` startet sie im Docker-Image `mcr.microsoft.com/playwright`, gepinnt per Digest auf die `playwright`-Version aus `package-lock.json`: `npm run test:browser:visual` vergleicht (Schritt im CI-Job `validate`), `npm run test:browser:update-references` schreibt die Referenzen neu. Das Skript bricht ab, wenn Lockfile-Version und Pin auseinanderlaufen. Das Skript ruft den Docker-Client nur an festen Pfaden auf (`/usr/bin`, `/usr/local/bin`, `/opt/homebrew/bin`), nicht über `PATH`. Der Container liest den Checkout nur lesend und installiert die Abhängigkeiten in einer eigenen Kopie; der Update-Modus bindet das Referenzverzeichnis beschreibbar ein, der Prüfmodus nur `.vitest/visual-regression/`, wohin er bei einem Fehlschlag Ist- und Differenzbilder kopiert. Im CI-Job `validate` lädt der Schritt „Archive visual regression failures“ dieses Verzeichnis nach einem Fehlschlag als Artefakt `visual-regression-failures` hoch. Chromium auf dem GitHub-Runner rastert Schrift anders als im Image (rund 1 % abweichende Pixel je Ansicht), deshalb laufen Erzeugung und Vergleich im selben Image. `.gitignore` lässt in diesem Verzeichnis nur `*-chromium-linux.png` zu.

Die Browser-Lane erzeugt keine Coverage-Ausgabe. `npm run test:coverage` misst die V8-Coverage beider Projekte gemeinsam und prüft die Schwellen in `vite.config.ts`. Global gelten 87 % Lines, 77 % Branches, 88 % Functions und 85 % Statements. Eigene Schwellen gelten für `src/domain/**` und `src/adapters/**`.

## Verzeichnisstruktur

Der Baum ist vollständig: Jedes Verzeichnis, unter dem Einträge stehen, führt alle seine Dateien und Unterverzeichnisse auf. Ausgenommen sind nur die kolokierten Tests (`*.test.*`). Ein Verzeichnis ohne eigene Einträge steht für seinen gesamten Inhalt. `scripts/architecture-tree.test.ts` prüft ihn in `npm run test` gegen alle Dateien, die Git führt oder nicht ignoriert: Der Test schlägt fehl, wenn ein Eintrag keine Beschreibung trägt, auf keinen existierenden Pfad passenden Typs zeigt oder ein aufgezähltes Verzeichnis eine nicht aufgeführte Datei enthält.

```
src/                              # Anwendungsquellcode
├── domain/                       # Domänenmodelle und Geschäftslogik
│   ├── catalogLineage.d.mts          # Typen der Profile-Importkette
│   ├── catalogLineage.mjs            # Profile-Importkette für die About-Provenienz (reines ESM)
│   ├── catalogLineage.ts             # Typsicherer Einstieg in catalogLineage.mjs
│   ├── catalogLineageValidation.ts   # Strukturprüfung und Auswahl der aktiven Sidecar-Lineage
│   ├── catalogReferenceProjection.ts # Aufgelöste Control-Links in der Katalog-View
│   ├── class2ImportLimits.d.mts      # Typen der Klasse-2-Ressourcengrenzen
│   ├── class2ImportLimits.mjs        # Klasse-2-Ressourcengrenzen (einzige Quelle, reines ESM)
│   ├── codeUnitOrder.d.mts          # Typ des UTF-16-Code-Unit-Komparators
│   ├── codeUnitOrder.mjs            # Locale-unabhängiger Stringvergleich für App und Skripte
│   ├── componentDefinitionModel.ts   # Domänenmodell der Component Definition
│   ├── controlRef.ts                 # Kataloggescopte interne Control-Referenzen
│   ├── controlRelationships.ts       # Link-Relationen, Beschriftungen, eingehende Links
│   ├── documentContent.ts            # Dokumentinhalt ohne Root-UUID und `last-modified`, Inhaltsgleichheit
│   ├── documentDiff.ts               # Struktureller Checkpoint-Diff (Pfad, Art, Wertart)
│   ├── evidenceExport.ts             # Vollständiges OSCAL-JSON und ausgewählte Einbettungen als ZIP
│   ├── germanCollation.ts            # Wiederverwendete deutsche Sortierkomparatoren
│   ├── identifierQuery.ts            # Query-Vertrag für Kennungssuchen (UUID v4/v5)
│   ├── integrity.ts                  # SHA-256 Integritätsprüfung
│   ├── jsonGuards.ts                 # Typwächter und Leser für JSON-Rohwerte
│   ├── mappingModel.ts               # Domänenmodell der Mapping Collection
│   ├── models.ts                     # Zwei-Schichten-Datentypen
│   ├── oscalBackMatterBase64.ts      # Base64-Buchhaltung des Klasse-2-Ressourcenlimits
│   ├── oscalClass2Import.ts          # Worker-interne Klasse-2-Pipeline ab den Bytes
│   ├── oscalComponentDefinition.ts   # Raw-Typen des Roots component-definition
│   ├── oscalDerivedGraph.ts          # Kontrollierter Builder des Ableitungswegs
│   ├── oscalDiagnostics.ts           # Gemeinsames Diagnosemodell aller Validierungsstufen
│   ├── oscalDocumentContext.ts       # Vertrauensklasse und Ableitungskontext
│   ├── oscalImportContract.ts        # Validatorpin, Worker-Timeout, Limit-Diagnosen
│   ├── oscalImportProcessing.ts      # Byte-Eintrittspunkt mit Herkunftsregister
│   ├── oscalImportTransport.ts       # Fragmentierter Rückweg aus Import- und Backup-Worker
│   ├── oscalMapping.ts               # Raw-Typen des Roots mapping-collection
│   ├── oscalObjectGraph.ts           # Objektgraph-Invariante und Ressourcenlimits
│   ├── oscalObjectPipeline.ts        # Gemeinsame objektorientierte Klasse-2-Prüfkette
│   ├── oscalObjectProvenance.ts      # Herkunftsfrage und fail-closed Diagnose
│   ├── oscalObjectWalk.ts            # Gemeinsamer Containerdurchlauf der Herkunftskette
│   ├── oscalProfile.ts               # Raw-Typen des Roots profile
│   ├── oscalRootDispatch.ts          # Stufe 2: Root-Dispatch
│   ├── oscalRootDocument.ts          # Root-Envelope des generischen Dispatch
│   ├── oscalSchemaBundle.ts          # Einziger Zugriffsweg auf die gepinnten NIST-Schemas
│   ├── oscalSchemaValidation.ts      # Stufe 3: JSON-Schema-Prüfung im Worker
│   ├── oscalSystemSecurityPlan.ts    # Raw-Typen des Roots system-security-plan
│   ├── oscalVersionMatrix.d.mts      # Typen der Versionsmatrix
│   ├── oscalVersionMatrix.mjs        # Root-Typ × OSCAL-Version × gepinntes Schema
│   ├── oscalVersionMatrix.ts         # Typsicherer Einstieg in oscalVersionMatrix.mjs
│   ├── placeholderNamespace.ts       # Erkennt BSI-Platzhalter als Prop-Namensraum
│   ├── profileAuthoring.ts           # Lesemodell und gezielte Patches der Profil-Importe
│   ├── profileExport.ts              # Validierter Profil-Export aus dem Builder-Graphen
│   ├── profileHints.ts               # Hinweise auf schemagültige, aber wirkungslose Profilkonstrukte
│   ├── profileImportList.ts          # Neuanlage eines Profils, Importe hinzufügen und entfernen
│   ├── profileModel.ts               # Domänenmodell des Profile
│   ├── profileResolutionBudget.ts    # Laufendes Arbeits- und Ausgabebudget
│   ├── profileResolutionBudgetLimits.d.mts # Typ der Arbeitsgrenze
│   ├── profileResolutionBudgetLimits.mjs   # Arbeitsgrenze (einzige Quelle, reines ESM)
│   ├── profileResolutionEngine.ts    # Orchestrator Import → Merge → Modify
│   ├── profileResolutionImportGraph.ts # Deterministischer, fail-closed Importgraph
│   ├── profileResolutionMerge.ts     # Phase 2: Merge
│   ├── profileResolutionMembers.ts   # Deskriptorbasierte Mitgliederzugriffe für Merge und Modify
│   ├── profileResolutionModify.ts    # Phase 3: Modify
│   ├── profileResolutionSelection.ts # Phase 1: Selektion
│   ├── profileSave.ts                # Explizites Speichern mit change-on-write
│   ├── profileTargetControls.ts      # Anforderungen eines Importziels nach Praktik und Gruppe
│   ├── projectProps.ts               # Registry der projekteigenen OSCAL-Props
│   ├── referenceGraph.ts             # Referenzgraph über alle vier Root-Typen (Stufe 5)
│   ├── referenceGraphContext.ts      # Auswertungskontext und Kantenablage
│   ├── referenceGraphEdges.ts        # Kanten für Profile, Mappings, Components
│   ├── referenceGraphIndex.ts        # Knotenindex je Dokument aus dem Quellgraphen
│   ├── referenceGraphModel.ts        # Knoten, Kanten, Zustände, Diagnostic-Codes
│   ├── referenceGraphPolicy.ts       # CI-Politik: fail-closed, Allowlist, Bericht
│   ├── referenceResolution.ts        # Fail-closed OSCAL-Referenzauflösung auf source
│   ├── repositoryPath.d.mts         # Typ des segmentweisen Pfadencodings
│   ├── repositoryPath.mjs           # Repository-Pfadencoding mit expliziter Slash-Behandlung
│   ├── requirementPackage.ts        # Aktives Anforderungspaket: Zustandsfunktion, Pins, Paketaufbau
│   ├── reviewTrail.ts               # Prüfvertrag: Standvergleich, Entscheidungsfold, Freigabeaktion
│   ├── rootUuidPolicy.ts            # Root-UUID-Erhalt je Neuanlage und Wiederverwendung
│   ├── scopeBoundary.ts              # Abgrenzung eines Anwendungsbereichs: Eintrag, Normalisierung, Zustandsfunktion
│   ├── scopeFoundations.ts           # Vollständigkeit und fehlende Feldpfade je Grundlagenkategorie
│   ├── scopeItems.ts                 # Kontexteinträge eines Anwendungsbereichs: acht Kategorien, Validator, Querregeln
│   ├── securityTargets.ts            # Schutzziel-Skala, Klassifikation, Facetten
│   ├── sha1.d.mts                   # Typ der SHA-1-Kompression
│   ├── sha1.mjs                     # SHA-1 (FIPS 180-4) für Git-Blob-IDs und UUIDv5
│   ├── sspAuthoring.ts               # SSP-Neuanlage und gezielte Patches auf den Quellgraphen
│   ├── sspCategoryContext.ts         # Gleichstand verifizierter Katalog-/Kategorienartefakte
│   ├── sspExport.ts                  # Validierter SSP-Export aus dem Builder-Graphen
│   ├── sspProcessApproval.ts         # Portable Prozessentscheidung, Kettenprüfung und Übergabe
│   ├── sspProcessEditing.ts          # Quellpatch für Prozessfelder und eigene Kategorien
│   ├── sspProcessProjection.ts       # Prozessprojektion und SHA-256-Bindung process-cia/3
│   ├── sspProcessProtection.ts       # Lesende Ableitung von Prozesskontext, CIA und Risikoanlass
│   ├── sspRequirements.ts            # Offene SSP-Pflichtstruktur je `oscal-version`
│   ├── sspTargetDeletion.ts          # Lokale Verwendungen und transaktionaler Löschschutz
│   ├── sspTargetObjects.ts           # Schutzbedarf, Kategorien-Patches und Bewertungsabdeckung
│   ├── sspSave.ts                    # Explizites SSP-Speichern mit unveränderter Root-UUID, Referenzprüfung
│   ├── sourceRegistry.d.mts          # Typen des Quellregisters
│   ├── sourceRegistry.mjs            # Verbindlicher Upstream-/Katalogvertrag
│   ├── sourceRegistry.ts             # Typsicherer Einstieg in sourceRegistry.mjs
│   ├── statementSegments.ts          # Reine Segmentierung des Anforderungssatzes
│   ├── __snapshots__/                # Pfadbasierter Versionsdrift des Assessment-Plan-Schemas
│   ├── oscalAssessmentPlan.ts        # Versionierte Raw-Typen des Assessment Plans
│   ├── assessmentPlanModel.ts        # Projektion des Prüfplans und explizite SSP-/Katalogbindung
│   ├── assessmentResultsModel.ts     # Projektion der Prüfergebnisse und explizite AP-/SSP-/Katalogbindung
│   ├── poamModel.ts                  # POA&M-Projektion und expliziter SSP-/AR-Kontext
│   ├── poamProgress.ts               # Fristlage mit Quellpfaden, Verantwortliche und erklärte Umsetzung je `poam-item`
│   ├── evidencePreview.ts            # Medienart-Allowlist und begrenzte Base64-Dekodierung
│   ├── evidenceIntegrity.ts          # Hashprüfung der `rlink`-Hashes gegen die eingebettete `base64`-Nutzlast einer Evidenzressource
│   ├── evidenceObservationReferences.ts # Klassifikation der `related-observations`-Referenzen für AR und POA&M
│   ├── evidenceReadModel.ts          # Evidenz aus Assessment Results und POA&M: Gültigkeit, Ressourcen, UUID-Referenzen
│   ├── systemSecurityPlanModel.ts    # Domänenmodell des SSP
│   ├── systemSecurityPlanSystemModel.ts # Domänenmodell der SSP-Systembeschreibung
│   ├── targetObjectCategories.ts     # Vollgraph-Prüfung und deterministischer Kategorienabschluss
│   ├── taxonomyVocabulary.ts         # Auflösung von Praktiken und Themen
│   ├── uuidV5.ts                     # Deterministische UUIDv5-Ableitung
│   ├── verbundStationMetrics.ts      # Kennzahlen der Stationskarten aus Dokumentgraph und Quellgraphen
│   ├── vocabulary.ts                 # BSI-Vokabular-Auflösung
│   ├── vocabularyNamespaces.ts       # Namespace-URLs aus dem Quellregister
│   ├── vocabularyRouteId.d.mts       # Typ der Routenkennung
│   ├── vocabularyRouteId.mjs         # Routenkennung aus dem Upstream-Pfad (einzige Quelle, reines ESM)
│   ├── vocabularyRouteId.ts          # Typsicherer Einstieg in vocabularyRouteId.mjs
│   ├── workspaceJson.ts              # Verlustfreie JSON-Zahlengrenze des Speichers
│   ├── workspaceCatalog.ts           # Minimale lokale Baseline-Projektion mit Controls und Part-IDs
│   ├── workspaceCatalogPin.ts        # Bindung lokaler Dokumente an ausgelieferte, verifizierte Katalogstände
│   ├── workspaceDiagnostics.ts       # Diagnosecodes von Verbundgraph, Aufnahme und Baseline-Projektion
│   ├── workspaceEdges.ts             # Acht dokumentübergreifende OSCAL-Referenzfelder
│   ├── workspaceGraph.ts             # Reiner Dokumentgraph eines Informationsverbunds
│   ├── workspaceGraphContext.ts      # Explizite Bindungen, interne Ressourcen und iterative Zykluserkennung
│   ├── workspaceGraphModel.ts        # Lokale und öffentliche Dokumentidentitäten, Graphzustände
│   ├── workspaceMembership.ts        # Validierte Aufnahme, Root-UUID-Konflikt und Ersetzen-Entscheidung
│   ├── workspaceModel.ts             # Informationsverbünde, Envelopes, Bindungen und Backup-Typen
│   ├── workspaceProfileResolution.ts # Transiente Profile Resolution mit Bindungen je Import-Pointer
│   ├── workspaceSemanticEdges.ts     # Baselinegescopte Control-/Statement- und Component-Referenzen
│   └── workspaceStations.ts          # Stationen, Root-Typ-Namen, Dokumentgültigkeit und Pflicht der Dokumentverweise
├── adapters/                     # Infrastruktur- und Datengrenzen
│   ├── browserDownload.ts            # Temporärer Browser-Download mit Cleanup
│   ├── oscalAdapter.ts               # OSCAL-Katalogkörper → Domain Model
│   ├── oscalComponentAdapter.ts      # Projektion der Component Definition
│   ├── oscalComponentDocument.ts     # Verlustfreier Dokumenteinstieg Component Definition
│   ├── oscalComponentReaders.ts      # Knotenleser und Diagnosen des Component-Adapters
│   ├── oscalDocument.ts              # Verlustfreier Dokumenteinstieg Katalog
│   ├── oscalImportGate.ts            # Main-Thread-Tor des Klasse-2-Imports über den Worker
│   ├── oscalMappingAdapter.ts        # Projektion der Mapping Collection
│   ├── oscalMappingDocument.ts       # Verlustfreier Dokumenteinstieg Mapping Collection
│   ├── oscalMappingReaders.ts        # Knotenleser und Diagnosen des Mapping-Adapters
│   ├── oscalProfileAdapter.ts        # Projektion des Profile
│   ├── oscalProfileDocument.ts       # Verlustfreier Dokumenteinstieg Profile
│   ├── oscalProfileReaders.ts        # Knotenleser und Diagnosen des Profile-Adapters
│   ├── oscalReaders.ts               # Struktur- und Elementleser der Adapter mit gebundener Diagnosefunktion
│   ├── oscalRootAdapters.ts          # Adapter-Registrierung je Root-Typ
│   ├── oscalRootDocumentParse.ts     # Root-Dispatch mit Root-Typ-Schranke für alle Dokumenteinstiege
│   ├── oscalRootDocumentSchema.ts    # Stufe 3 für geparste Root-Dokumente, getrennt vom Katalogpfad
│   ├── oscalAssessmentPlanAdapter.ts # Assessment-Plan-Projektion, ausschließlich Klasse 2
│   ├── oscalAssessmentPlanDocument.ts # Verlustfreier Dokumenteinstieg Assessment Plan
│   ├── oscalAssessmentPlanReaders.ts # Strukturleser, Identitätsindizes und Diagnosen
│   ├── oscalAssessmentPlanSelections.ts # Control-Auswahl, Prüfsubjekte und Teile
│   ├── oscalAssessmentPlanTasks.ts   # Aktivitäten und rekursive Aufgaben
│   ├── oscalAssessmentResultsAdapter.ts # Assessment-Results-Projektion, ausschließlich Klasse 2
│   ├── oscalAssessmentResultsDocument.ts # Verlustfreier Dokumenteinstieg Assessment Results
│   ├── oscalAssessmentResultsFindings.ts # Findings, Risiken und Maßnahmen
│   ├── oscalAssessmentResultsReaders.ts # Referenzauflösung, Herkünfte und Aufgabenzyklen
│   ├── oscalPoamAdapter.ts           # POA&M-Projektion, ausschließlich Klasse 2
│   ├── oscalPoamDocument.ts          # Verlustfreier Dokumenteinstieg POA&M
│   ├── oscalPoamReaders.ts           # POA&M-Items und typisierte Kontextreferenzen
│   ├── oscalSspAdapter.ts            # Projektion des SSP, nur Vertrauensklasse 2
│   ├── oscalSspControl.ts            # SSP-Projektion von control-implementation
│   ├── oscalSspDocument.ts           # Verlustfreier Dokumenteinstieg SSP
│   ├── oscalSspReaders.ts            # Knotenleser, Referenzprüfungen und Diagnosen des SSP-Adapters
│   ├── oscalSspSystem.ts             # SSP-Projektion von system-characteristics und system-implementation
│   ├── profileAnalysisClient.ts      # Wiederverwendbarer Analyse-Worker mit Abbruch und Basisübertragung
│   ├── profileWorkbench.ts           # Einmal-Worker für Verbundansicht, unabhängige Analyse und Export
│   ├── reviewTrailWork.ts            # Client des Prüf-Workers: Hash und Diff ohne In-Process-Fallback
│   ├── storedZip.ts                  # Größenbegrenzter ZIP-STORE-Encoder mit CRC-32 und sicheren Pfaden
│   ├── sspWorkbench.ts               # SSP-Export über den Worker der Informationsverbünde
│   ├── workspaceBackup.ts            # Begrenzter Backup-Einstieg über einen Modul-Worker
│   ├── workspaceBackupContract.ts    # Redigierte Backup-Diagnosen und Workerfrist
│   ├── workspaceBackupProcessing.ts  # Backup-Validierung und Klasse-2-Dokumentprüfung
│   ├── workspaceBackupStorage.ts     # Backup-Snapshots innerhalb der Speichertransaktionen
│   ├── workspaceBackupStructure.ts   # Geschlossene Bündelform und Beziehungsintegrität
│   ├── workspaceDatabaseLifecycle.ts # Fristgebundenes Öffnen und Löschen der Datenbank
│   ├── workspaceDocumentAdmission.ts # Zustandsabhängige Sourcevalidierung, Dokumentzustände und Referenzpointer
│   ├── workspaceDraftSource.ts       # Sourcegrenzen und Root-Bindung ohne Schemaprüfung
│   ├── workspaceMigration.ts         # Vorwärtsmigration in einer versionchange-Transaktion
│   ├── workspaceRecoveryJson.ts      # Typisierte Graphkodierung für Rettungsexporte
│   ├── workspaceRecoveryStorage.ts   # Nativer IndexedDB-Snapshot aller Stores neuerer Datenbanken
│   ├── workspaceRestorePackage.ts    # Paketkonflikte des Verbund-Restores: abweichendes Paket und fremde Paketverweise
│   ├── workspaceStorageFailure.ts    # Redigierte Speicherfehler und monotone Zeitstempel
│   └── workspaceStore.ts             # Transaktionaler Dexie-Speicher für Informationsverbünde
├── state/                        # Globaler Anwendungszustand
│   ├── CatalogContext.tsx            # Katalog-Kontextprovider
│   ├── MobileNavigationContext.ts    # Mobiler Navigationszustand für Sheet-Mount-Gates
│   ├── NavigationPendingContext.ts   # Wartezustand der Navigation für Shell und Dialoge
│   ├── SearchSelectionContext.ts     # Zugriff auf die flüchtige Suchauswahl
│   ├── SearchSelectionProvider.tsx   # Suchauswahl über Routenwechsel mit Scope-Reset
│   ├── WorkspaceContext.tsx          # Zustand des Bereichs Informationsverbünde: Speicher, Verbundansicht, Meldungen, Autosave
│   ├── catalogArtifacts.ts           # Auslieferungsvertrag und Ladevorgang je Katalog
│   ├── catalogParseWorker.ts         # Typisierter Client des Katalog-Parser-Workers
│   ├── catalogParsing.ts             # Parsepipeline für Worker und Main-Thread-Fallback
│   ├── catalogReducer.ts             # Zustand der Katalogsammlung
│   ├── processDecisionDrafts.ts      # Entwürfe der Freigabedialoge je Dokument im Arbeitsspeicher des Tabs
│   ├── workspaceCatalogSession.ts    # Verifizierte Kataloge und ausgelieferte Stände der Sitzung für den Arbeitsbereich
│   ├── workspaceDocuments.ts         # Dokumentoperationen der Stationen über den Speicher
│   ├── workspaceNotices.ts           # Benannte Speichermeldungen und Quota-Schwelle
│   ├── workspaceProfileAnalysis.ts   # Schnappschuss und Ableitung der Profilanalyse
│   ├── workspaceProfileAnalysisSession.ts # Sitzungscache und abbrechbare Vorbereitung der Editoranalyse
│   ├── workspaceRestore.ts           # Offene Sitzungseingaben eines Restore-Zielbereichs und ihre Verwerfung
│   ├── workspaceSession.ts           # Web-Locks-Koordination der Tabs: Sitzungsanmeldung und exklusive Gesamtlöschung
│   └── workspaceVerbundView.ts       # Verbundansicht aus Speicher und Dokumentgraph
├── hooks/                        # Wiederverwendbare React Hooks
│   ├── breakpointQueries.ts          # Media Queries der Breakpoints: rem-Grenzen und Desktop-Bedingung mit Eingabemöglichkeit
│   ├── mobileDrawerGesture.ts        # Entscheidungen der Wischgesten (Richtung, Wurf, Freigabe)
│   ├── useActiveVocabulary.ts        # Katalog-/Control-gescopte Vokabularkarte
│   ├── useBottomSheetDrag.ts         # Ziehen und Wegwischen mobiler Bottom Sheets
│   ├── useCatalog.ts                 # Katalog-Daten
│   ├── useClipboard.ts               # Kopieren in die Zwischenablage mit Rückmeldung
│   ├── useCloseDrawerOnNavigation.ts # Schließt die mobile Schublade bei jeder Navigation
│   ├── useControlNavigation.ts       # Kataloggescopte Detailnavigation
│   ├── useControlSelection.ts        # Katalog-/Gruppen-gescopte Auswahl
│   ├── useDocumentDetailPage.ts      # Scroll- und Fokusvertrag der mobilen Detailseite
│   ├── useDragToResize.ts            # Größenänderung von Panels per Ziehen
│   ├── useFilterParams.ts            # URL-Parameter-Sync
│   ├── useFilteredControls.ts        # Filterlogik
│   ├── useGlobalEventListener.ts     # Globale Listener mit stabilem Cleanup
│   ├── useGuidanceOverflow.ts        # Scopegebundener Guidance-/Messzustand
│   ├── useInputModality.ts           # Letzte Eingabeart als `data-input-modality` an `<html>`
│   ├── useMediaQuery.ts              # Responsive Design
│   ├── useMobileDrawerPlacement.ts   # Lage und Scroll-Sperre der mobilen Navigationsschublade
│   ├── useMobileDrawerResizeSnap.ts  # Sofortige Lage von Schublade und Seite bei Breitenwechsel
│   ├── useMobileDrawerSwipe.ts       # Wischgesten der mobilen Navigationsschublade
│   ├── useModalDialog.ts             # Fokusfalle und inerter Hintergrund modaler Dialoge
│   ├── useOverlayScrollbars.ts       # Überlagernde, beim Scrollen eingeblendete Scrollleisten
│   ├── useRowWindow.ts               # Windowing für Listen einheitlicher Zeilenhöhe
│   ├── useScrollLock.ts              # Reversible Scroll-Sperre am Dokument (`html`)
│   ├── useTabletDetailPanel.ts       # Fokus- und Escape-Vertrag des Tablet-Inline-Detailpanels
│   ├── useTreeNavigation.ts          # Sichtbare Baumreihenfolge, Expansion und roving tabindex
│   └── useWorkspace.ts               # Zustand des Bereichs Informationsverbünde
├── features/                     # Feature-Module (Seite + Komponenten)
│   ├── catalog/                      # Katalogansicht
│   │   ├── CatalogBrowser.tsx            # Katalogseite mit Tabelle, Filtern und Detailpanel
│   │   ├── CatalogDesktopSidebar.tsx     # Ein- und ausklappbare Filterleiste (Desktop)
│   │   ├── CatalogDetailPanel.tsx        # Detailpanel einer Anforderung
│   │   ├── selectionExport.ts           # Auswahl-/Gesamtkatalog-CSV-Pfade und Dateinamen
│   │   ├── CatalogExportMenu.tsx         # Exportmenü der Toolbar
│   │   ├── CatalogMobileExportSheet.tsx  # Export als Bottom Sheet (mobil)
│   │   ├── CatalogMobileFilterSheet.tsx  # Filter als Bottom Sheet (mobil)
│   │   ├── CatalogMobileList.tsx         # Trefferliste außerhalb des Desktops mit Auswahlmodus
│   │   ├── CatalogMobileSelectToggle.tsx # Auswahl-Schalter außerhalb des Desktops (Katalog und Suche)
│   │   ├── CatalogMobileSelectionBar.tsx # Auswahlleiste (mobil): „Fertig“ und Export mit Zähler
│   │   ├── CatalogSelectionChip.tsx      # Zähler-Chip „n ausgewählt“ (Katalog und Suche)
│   │   ├── CatalogTargetNotFound.tsx     # Hinweis auf ein nicht gefundenes Routenziel
│   │   ├── CatalogToolbar.tsx            # Titel, Trefferzahl und Aktionen
│   │   ├── catalogScopeTitle.ts          # Bereichsüberschrift und Dokumenttitel eines Scopes
│   │   ├── catalogShortTitle.ts          # Kurztitel eines Katalogs für Seitenleistenkopf und Werkzeugleiste
│   │   ├── ControlClassification.tsx     # Kriterien-Badges und Legenden-Einträge
│   │   ├── ControlDependencies.tsx       # Aus- und eingehende Control-Links
│   │   ├── ControlDetail.tsx             # Detailansicht einer Anforderung
│   │   ├── ControlDetailSection.tsx      # Abschnittsrahmen der Detailansicht
│   │   ├── ControlGuidance.tsx           # Umsetzungshinweis mit Auf- und Zuklappen
│   │   ├── ControlHierarchy.tsx          # Eltern- und Kind-Anforderungen
│   │   ├── ControlListLink.tsx           # Link-Zeilen in „Zusammenhänge“ mit gemeinsamer Kennungsspalte
│   │   ├── ControlMetadata.tsx           # Kennungen und Elternbezug
│   │   ├── ControlMobileReferenceRow.tsx # Tabellenzeile der Mobilansicht
│   │   ├── ControlSecurityContext.tsx    # Schutzziele und Gefährdungen in „Schutzziele und Gefährdungen“
│   │   ├── ControlSecurityTargets.tsx    # Raster der Schutzziel-Relevanz
│   │   ├── ControlSources.tsx            # Aufgelöste Quellenverweise
│   │   ├── ControlStatement.tsx          # Segmentierter Anforderungstext mit Inline-Begriffen
│   │   ├── ControlStatementDetails.tsx   # Nicht im Satz gefundene Angaben und Dokumentation
│   │   ├── ControlTable.tsx              # Gefensterte Anforderungstabelle mit Auswahl und Sortierung
│   │   ├── ControlTaxonomy.tsx           # Zielobjekt- bzw. Tag-Gruppe und WLAN-Taxonomie
│   │   ├── ControlTaxonomyBreadcrumb.tsx # Taxonomiebegriffe im Kopf (`panel`/`page`) oder im Scrollbereich (`tablet-panel`)
│   │   ├── ControlVocabularyPrimitives.tsx # Gemeinsame Bausteine der Vokabularanzeige
│   │   ├── FilterPanel.tsx               # Filterpanel
│   │   ├── filterDimensions.ts           # Konfiguration der flachen Filterdimensionen des Filterpanels
│   │   ├── useAdaptiveFilterHeader.ts   # Mobile Kopf-/Listenhöhe messen und Scrollmodus wählen
│   │   └── SecurityTargetFilterSection.tsx # Schutzziel-Facetten im Filterpanel
│   ├── export/                       # CSV-Export
│   │   └── csvExport.ts                  # CSV-Erzeugung mit Formelschutz
│   ├── home/                         # Startseite
│   │   ├── HomePage.tsx                  # Startseite mit Katalogkennzahlen und Praktikenliste
│   │   └── startPagePrerender.tsx        # Serverseitiges Markup der Startseite für den Build
│   ├── pages/                        # About, Impressum, Datenschutz, Lizenzen
│   │   ├── AboutPage.tsx                 # About mit Provenienz der Kataloge
│   │   ├── DatenschutzPage.tsx           # Datenschutzerklärung aus VITE_IMPRESSUM_*
│   │   ├── ImpressumPage.tsx             # Impressum aus VITE_IMPRESSUM_*
│   │   └── LizenzenPage.tsx              # Lizenzen
│   ├── search/                       # Volltextsuche
│   │   ├── SearchPage.tsx                # Suchseite mit Ergebnisliste
│   │   ├── SearchResultsToolbar.tsx      # Auswahl und CSV-Export der Treffer
│   │   ├── searchRanking.ts              # Trefferbewertung als reine Funktion
│   │   └── useSearch.ts                  # FlexSearch-Index mit begrenztem Cache
│   ├── vocabularies/                 # Vokabular-Seiten
│   │   ├── VocabularyEntryCard.tsx       # Karte eines Vokabulareintrags
│   │   ├── VocabularyNamespacePage.tsx   # Einträge eines Namespace
│   │   ├── VocabularyOverviewPage.tsx    # Übersicht aller Vokabulare
│   │   └── vocabularyTitle.ts            # Anzeigetitel je Vokabulardatei
│   ├── vocabulary/                   # Vokabular-Anzeige-Helpers
│   │   └── display.ts                    # Offizielle Stufen, Beschriftungen, Tooltips
│   └── workspace/                    # Arbeitsbereich
│       ├── CatalogPinNotice.tsx          # Schreibschutz durch den gebundenen Katalogstand, Bindungsangebot
│       ├── DocumentMarks.tsx             # Herkunftslabel und Statuswort lokaler Dokumente
│       ├── DocumentReferenceDetail.tsx   # Dokumentroute: Bearbeitung für Profile/SSP, Lesepfad für Assessment Results
│       ├── EditorFrame.tsx               # Werkzeugleiste und rechtes Panel einer Bearbeitungsansicht
│       ├── ReferenceEdges.tsx            # Referenzkanten eines Dokuments mit Feld, Pflicht und Zustand
│       ├── RestoreSheet.tsx              # Prüfblatt „Sicherung wiederherstellen“: Datei, offene Eingaben, Vorschau, Bestätigung
│       ├── WorkspaceDeleteDialog.tsx     # Bestätigung der Gesamtlöschung: Sicherungsangebot, weitere Tabs, Warte- und Fehlerzustand
│       ├── RestoreSheetParts.tsx         # Abschnitte, Meldungen, Vorschautabelle und Klärungszeilen des Prüfblatts und des Löschdialogs
│       ├── StationCards.tsx              # Fünf Stationskarten der Verbund-Übersicht mit Statuswort und Kennzahl
│       ├── RequirementPackageState.tsx   # Paketzustand für Paketspalte, „Bleibt erhalten“ und Zeile „Anforderungspaket:“ im Verbundkopf
│       ├── PackagePickPage.tsx           # Ansicht „Anforderungspaket festlegen“ als lokaler Zustand der Verbund-Übersicht
│       ├── ScopeMembershipViews.tsx      # Auswahl, Wechsel, Aufheben und Neuanlage von Verbundzuordnungen
│       ├── ScopeOverviewPage.tsx         # Anlage und Übersicht eines Anwendungsbereichs mit Umbenennen und zugeordneten Verbünden
│       ├── ScopeFoundationEditor.tsx    # Editor für Kontext, Compliance und interessierte Parteien
│       ├── ScopeFoundationsPage.tsx     # Gemeinsame Grundlagen mit acht Kategorien und ihren Einträgen
│       ├── ScopeFoundationsSummary.tsx  # Grundlagenkarte, Link, Kategorienamen und Statusübersicht
│       ├── ScopeBoundary.tsx             # Karte „Abgrenzung“ und Ansicht „Abgrenzung erfassen“ als lokaler Zustand der Übersicht
│       ├── StationStrip.tsx              # Stationsreiter unter der Kopfzeile mit Statuspunkt, alle Layoutstufen
│       ├── VerbundExportDialog.tsx       # Verbundsicherung aller Einstiege (useVerbundExport) und Umfangsdialog bei mitgeführtem Anwendungsbereich, Angaben aus der erstellten Datei
│       ├── VerbundOverviewPage.tsx       # Arbeitsbereich: Anwendungsbereiche und alle Verbünde; Verbünde anlegen, umbenennen, mit Bestätigung löschen, sichern, wiederherstellen
│       ├── VerbundPage.tsx               # Verbund-Übersicht mit Kopf und Stationskarten; Stationsrouten mit Dokumentliste und Diagnosen
│       ├── WorkspaceFileImport.tsx       # Klasse-2-Dateiaufnahme für Profile, SSP und Assessment Results
│       ├── WorkspaceNotices.tsx          # Speichermeldungen mit Export bzw. Neu laden; Gesamt- und Verbundexport als Download
│       ├── WorkspaceForms.tsx            # Namensformular, Speicherfehler und Abschnittskopf der Arbeitsbereichsseiten
│       ├── WorkspaceStatePage.tsx        # Lade-, Nicht-gefunden- und Fehlerzustand im Bereich
│       ├── useDocumentEditor.ts          # Gemeinsamer Arbeitsstand: Laden, Autosave, Speichern, Übernahme, Export, Löschen
│       ├── usePendingWrite.ts            # Sperrt ein neu aufgebautes Namensformular bis zum Ergebnis des laufenden Schreibvorgangs
│       ├── profile/                      # Profile-Station
│       │   ├── ImportCard.tsx                # Ein Import: Ziel, Zweigwahl, Auswahl und Ausschlüsse
│       │   ├── ImportTargetPicker.tsx        # Importziele nach Herkunft, andere Version ausgegraut
│       │   ├── ImportsTab.tsx                # Reiter Importe mit „Import hinzufügen“
│       │   ├── NewProfileForm.tsx            # Neuanlage: Titel, dann Importziel
│       │   ├── PackagePanel.tsx              # Anforderungspaket, Speicherstand, Export und Speichern
│       │   ├── ProfileDiagnostics.tsx        # Aufklappbare Diagnoseleiste der Hauptspalte
│       │   ├── ProfileEditorPage.tsx         # Bearbeitungsansicht eines Profils auf der Dokumentroute
│       │   ├── ProfileMarks.tsx              # Herkunftsmarke, OSCAL-Schlüssel, Tabellen-Checkbox, Aufwand
│       │   ├── RequirementSelection.tsx      # Auswahl einzelner Anforderungen mit Kontextwahl
│       │   ├── SelectionCriteria.tsx         # Einzel-IDs und Glob-Muster eines Selektorbereichs
│       │   ├── useImportTargets.ts           # Wählbare Importziele des Verbunds und der Auslieferung
│       │   ├── useProfileAnalysis.ts         # Verzögerte Analyse des Arbeitsstands
│       │   └── useProfileEditor.ts           # Importbindungen, change-on-write und Freigabe über useDocumentEditor
│       ├── review/                       # Prüf- und Freigabeansicht
│       │   ├── CapabilityContract.tsx        # Was Workspace, `metadata.actions` und `metadata.revisions` tragen
│       │   ├── DecisionForm.tsx              # Freigabeformular mit Rolle, Partei und Begründung
│       │   ├── ReviewPanel.tsx               # Verlauf, Stand und Freigabe eines Dokuments
│       │   ├── ReviewSection.tsx             # Aufklappbare Prüfspur einer Dokumentseite, folgt dem Arbeitsstand einer Bearbeitungsansicht
│       │   ├── ReviewTab.tsx                 # Reiter Prüfung: Prüfpunkt, Entscheidungen und Freigabe
│       │   ├── reviewView.ts                 # Ableitung der Anzeige aus Trail und Stand
│       │   └── useReviewTrail.ts             # Trail laden, Prüfpunkt setzen, Entscheidung schreiben
│       ├── assessment/                   # Assessment-Results-Leseansicht
│       │   ├── AssessmentResultsPage.tsx    # Dokumentkopf, Ergebniswahl, Abschnitte und Modelldiagnosen
│       │   ├── AssessmentResultList.tsx     # Findings, Observations und Risks mit begrenzter Listengröße
│       │   ├── AssessmentDetail.tsx         # Rückverfolgung, Urheberangaben und Evidenz im Detail
│       │   ├── loadAssessmentResults.ts     # Ausgewähltes Dokument und lokale AP→SSP-Kontextbindung
│       │   ├── assessmentRelations.ts       # Dokumentweite UUID-Indizes und aufgelöste Rückverweise
│       │   └── EvidenceResourcePreview.tsx  # Metadaten; Vorschau, Download und Hashprüfung auf Nutzeraktion
│       ├── poam/                         # POA&M-Station
│       │   └── PoamProgressList.tsx          # Lesende Fristenliste über alle POA&Ms des Verbunds
│       └── ssp/                          # SSP-Station
│           ├── NewSspForm.tsx                 # Neuanlage: Titel, dann Baseline
│           ├── SspDocumentContent.tsx         # Ausgewähltes SSP ableiten, Inhalte und Modelldiagnosen lesen
│           ├── SspEditorPage.tsx              # Bearbeitungsansicht eines SSP auf der Dokumentroute
│           ├── SspFields.tsx                  # Inaktive Textfelder und aufklappbare Listen der Projektion
│           ├── SspFormControls.tsx            # Text-, Auswahlfeld und Zeilenliste mit stabilen Zeilenschlüsseln
│           ├── SspFormSections.tsx            # Formulare für Metadaten, Baseline, Systemmerkmale, Systemimplementierung, Anforderungen
│           ├── SspProcessFields.tsx           # Prozesskontext, Schutzziele und eigene Kategorien
│           ├── SspProcessSection.tsx          # Prozessliste, Status und Bearbeitung
│           ├── SspProcessApproval.tsx         # Leitungsfreigabe je Prozess: Stand, Angebot, Sperrgrund
│           ├── SspProcessApprovalDialog.tsx   # Dialoge „Freigabe dokumentieren“ und „Freigabe zurücknehmen“
│           ├── SspTargetFields.tsx            # Schutzbedarf, Kategorien, Inventarbezüge und Verantwortlichkeiten
│           ├── useBaselineControls.ts         # Control-IDs der gebundenen Baseline
│           └── useSspEditor.ts                # Baseline-Bindung, Speichern mit Referenzprüfung und Export über useDocumentEditor
├── components/                   # Wiederverwendbare UI-Komponenten
│   ├── AreaSwitch.tsx                # Bereichswechsel Katalog / Arbeitsbereich
│   ├── BackdropTint.tsx              # Abdunklung hinter mobilen Bottom Sheets und Bestätigungsdialogen als Kind-Element
│   ├── Badge.tsx                     # Badge-Varianten
│   ├── BottomSheet.tsx               # Modaler Rahmen mit optionaler Ziehgeste für mobile Sheets
│   ├── Button.tsx                    # Button-Varianten und -Größen
│   ├── CheckboxLabel.tsx             # Checkbox mit Beschriftung und Zähler
│   ├── ConfirmDialog.tsx             # Modale Bestätigung zerstörender Aktionen
│   ├── FilterSection.tsx             # Aufklappbarer Filterabschnitt
│   ├── Footer.tsx                    # Seitenfuß
│   ├── HeaderBar.tsx                 # Kopfleiste mit Marke, Bereichswechsel, Katalogsuche und Kontext rechts
│   ├── ModalPortal.tsx               # Eigene Ebene modaler Dialoge neben `#root`
│   ├── NavigationPendingStatus.tsx   # Statusbereich „Seite wird geladen…“, auch im Dialog
│   ├── ScopeSwitcher.tsx             # Kontextwahl im Kopf der Navigationsleiste und Verbundwahl im App-Kopf
│   ├── StatusMeta.tsx                # Status-Badges für Modalverb, Niveau, Aufwand
│   ├── Tooltip.tsx                   # Hover- und antippbare Begriffserklärungen
│   ├── TreeNav.tsx                   # Gruppenbaum der Navigation
│   ├── icons.tsx                     # Inline-SVG-Icons (Lucide)
│   ├── legendStyles.ts               # Legendenschema für Legenden und Vokabelkarten
│   └── tooltipPlacement.ts           # Begrenzung eines geöffneten Tooltips auf Panel und Fenster
├── app/                          # Anwendungshell
│   ├── AppShell.tsx                  # Layoutrahmen (Kopf, Schublade, <main> mit Outlet)
│   ├── CatalogSwitcher.tsx           # Auslöser und Liste für den Katalog-Schnellwechsel
│   ├── appRoutes.tsx                 # Routentabelle des Data-Routers samt Lazy-Routen und Fehlergrenze
│   ├── initialPage.ts                # Begrenztes Vorladen der Einstiegsseite vor dem ersten Render
│   ├── lazyPage.ts                   # Seitenmodul einer Lazy-Route (Laden und Vorladen)
│   ├── lazyRouteModules.d.mts        # Typen der Preload-Tabelle
│   ├── lazyRouteModules.mjs          # Seitenmodule der Lazy-Routen für den Build-Preload
│   ├── navigationPending.tsx         # Wartezustand der Navigation und Ladehinweis der Shell
│   ├── PageScroll.tsx                # Scrollfläche für Seiteninhalte
│   ├── PageTitle.tsx                 # Deklarativer Routentitel (hebt <title> in den <head>)
│   ├── pageTitles.ts                 # Feste Seitentitel als einzige Quelle der Wahrheit
│   ├── RouteBoundary.tsx             # Lade- und Fehlerfläche der Routen in <main>
│   ├── routePrefetch.ts              # Vorladen von Lazy-Routen bei Navigationsabsicht
│   ├── routes.ts                     # Kanonische URL-Builder und Resolver
│   ├── searchFocus.ts                # Navigationszustand „Suche öffnen und fokussieren“
│   ├── ShellSidebar.tsx              # Inhalt von Seitenleiste und Schublade je Bereich
│   ├── staticPageRoutes.tsx          # Statische Routen samt deklariertem Titel
│   ├── staticTitleFallback.ts        # Entfernt den markierten index.html-Titel
│   ├── useShellArea.ts               # Bereich aus dem Pfad, Speicheröffnung und Bereichswechsel mit Autosave
│   ├── VerbundPath.tsx               # Pfad „Arbeitsbereich / Verbundname“ mit Verbundwahl oder „Arbeitsbereich / Anwendungsbereich“ im App-Kopf
│   └── vocabularyDetailPage.ts       # Lazy-Seite des Vokabulardetails
├── workers/                      # Modul-Worker
│   ├── catalogParser.worker.ts       # Klasse-1-Katalogparser
│   ├── oscalImport.worker.ts         # Klasse-2-Import
│   ├── profileWorkbench.worker.ts    # Verbundansicht, Profilanalyse, Profil- und SSP-Exportprüfung mit Schemastufe
│   ├── profileWorkbenchRequests.ts   # Anfragearten des Workers der Informationsverbünde
│   ├── reviewTrail.worker.ts         # Content-Hash und struktureller Diff je Prüfanfrage
│   └── workspaceBackup.worker.ts     # Backup-Eingangsprüfung
├── test/                         # Testinfrastruktur (siehe docs/OSCAL_ROUND_TRIP.md)
│   ├── browser/                      # Chromium-Browser-Lane
│   │   ├── a11yCatalogState.ts          # Synthetischer Katalogzustand für Accessibility-Prüfungen
│   │   ├── appShellRouter.ts             # Shell mit echter Routentabelle im Speicher-Router
│   │   ├── axeAssertions.ts             # WCAG-A/AA-Prüfung mit Zustands- und Elementdiagnose
│   │   ├── browserCommands.d.ts          # Typen der Browser-Commands
│   │   ├── browserEgressDecision.ts      # Reine Egress-Entscheidung
│   │   ├── browserEgressGuard.ts         # Playwright-Egress-Guard
│   │   ├── browserSafeArea.ts            # CSS-env-Safe-Area-Inset über CDP für Sheet-Geometrieprüfungen
│   │   ├── browserFontSize.ts            # Browser-Standardschrift über CDP für rem-Breakpoint-Tests
│   │   ├── browserReducedMotion.ts       # Emuliertes prefers-reduced-motion für die Kaskadenprüfung
│   │   ├── browserSetup.ts               # Setup der Browser-Lane mit Egress-Prüfung
│   │   ├── browserTouchInput.ts          # Echte Touch-Eingaben über CDP für Gestentests
│   │   ├── egressOracleContract.d.mts    # Typen der Negativfälle
│   │   ├── egressOracleContract.mjs      # Negativfälle des Egress-Orakels
│   │   ├── __screenshots__/              # Linux-Referenzbilder der visuellen Regression
│   │   ├── mobileDrawerHarness.ts        # App-Shell-Aufbau der Drawer-Browser-Tests
│   │   ├── tabletCatalogFixture.ts       # Katalogzustand mit langer Liste und vollen Details für Tablet-Prüfungen
│   │   └── workspaceStoreFixtures.ts    # Gemeinsame Speicherfixtures und Verbindungsbereinigung
│   ├── fixtures/                     # Testfixtures, darunter der NIST-Orakelkorpus
│   ├── catalogState.ts               # Sammlungsfelder des CatalogState für Komponententests
│   ├── deviceProfile.ts              # Geräte aus Breite und Touch für Komponententests der Breakpoint-Abos
│   ├── documentTitle.ts              # Prüft den Seitentitel auf genau ein <title>
│   ├── eslintWithoutTypes.ts         # Repo-ESLint ohne Project Service für Regeltests
│   ├── fakeWorkspacePort.ts          # WorkspacePort-Fake und Meldungsabfrage für Shell-Tests des Bereichs Informationsverbünde
│   ├── fakeLocks.ts                  # Web-Locks-Nachbildung für jsdom-Tests der Sitzungskoordination
│   ├── fakeWorker.ts                 # Worker-Testdouble und Installation als globaler `Worker`
│   ├── noNetwork.ts                  # Werfende Stubs für fetch, XMLHttpRequest und sendBeacon
│   ├── oscalGraphCompare.ts          # Graphvergleich mit Object.is-Semantik
│   ├── oscalRoundTrip.ts             # No-op-Round-trip-Harnisch
│   ├── oscalStructure.ts             # Strukturorakel (Zählregeln A und B)
│   ├── renderAppShell.tsx            # Rendert die Shell mit echter Routentabelle für Komponententests
│   ├── renderWorkspaceArea.tsx       # Shell mit WorkspaceProvider für Router-Tests des Bereichs Informationsverbünde
│   ├── restoreWorkspaceBackup.ts     # Testhelfer für Dateivorschau und bestätigten Gesamt-/Verbund-Restore
│   ├── reviewTrailFixtures.ts        # Prüfspur-Mocks und Katalogquellen für die WorkspaceStore-Verträge
│   ├── verbundRestorePreviewContract.ts # Gemeinsamer Verbundrestore-Vertrag für Adaptertests und native IndexedDB
│   ├── workflowFixtures.ts           # Job-Blöcke und temporäre Repository-Fixtures für Skripttests
│   ├── workspaceAreaFixture.ts       # Speicherfixture mit Sentinels für den Arbeitsbereich
│   └── workspaceNodeWorkers.ts       # In-Process-Ersatz für Import-Gate und Backup-Worker in Node-Tests
├── index.css                     # Tailwind-Einstieg und einzige Quelle der Gestaltungstokens
├── main.tsx                      # Einstiegspunkt
├── test-setup.ts                 # Vitest-Setup der Projekte node und jsdom
└── vite-env.d.ts                 # Typen der Vite-Umgebungsvariablen

public/data/                      # Generierte Katalog-Daten (nicht im Repo)

public/start-page.js               # Startet React nach Anwendung des App-Stylesheets

scripts/                          # Build-, CI- und Wartungsskripte
├── backmerge-main-to-develop.mjs     # Übernahme-Lane main → develop
├── bootstrap.mjs                     # npm run setup für frische Checkouts und Worktrees
├── branchLineFixtures.ts             # Git-Testvorlage der Übernahme- und Release-Lane
├── catalog-sync-guard.mjs            # Fail-closed Prüfung von Sync-PRs
├── catalog-sync-policy.mjs           # Prüfung der Repository-Policy
├── check-catalog-freshness.d.mts     # Typen der Frischeprüfung
├── check-catalog-freshness.mjs       # Frischeprüfung der lokalen Katalogdaten
├── check-deploy-idempotency.mjs      # Redundanten Fallback-Deploy desselben Commits verhindern
├── check-seo-titles.d.mts            # Typen der Titelvertragsprüfung
├── check-seo-titles.mjs              # Titelvertrag der gebauten HTML-Auslieferung
├── cherry-pick-prepare.mjs           # Cherry-Pick-PR develop → main und Guard-CLI
├── cherry-pick-verify.mjs            # Prüfung der Cherry-Pick-Lane für Guard, Vorbereitung und Übernahme
├── ci-scope.mjs                      # Scope-Entscheider für Step-Skips im Job validate
├── companion-artifacts.mjs           # Entdeckung, Schlüssel und Lifecycle der Begleitartefakte
├── contentHashes.d.mts             # Typen der SHA-256- und Git-Blob-Helfer
├── contentHashes.mjs               # SHA-256 und Git-Blob-IDs für Node-Skripte
├── control-identity-delta.mjs        # Control-Identitätsdelta zwischen Snapshots
├── deployChecksums.d.mts            # Typen des Prüfsummen-Manifests
├── deployRunDisplay.mjs              # Geprüfte Log-Ausgabewerte der Deploy-Skripte
├── deployChecksums.mjs               # Prüfsummen-Manifest SHA256SUMS der Pages-Auslieferung
├── fetch-catalog.mjs                 # Registry-gesteuerter Abruf, Validierung und Ausgabe
├── fixtures/                         # Prüfkopie des CodeRabbit-Konfigurationsschemas v2
├── git-changed-files.mjs             # Geänderte Dateien eines Pull Requests
├── githubApiFetch.mjs                # Gemeinsamer GitHub-JSON-Abruf der CI-Guards
├── greptile-review-nudge.mjs         # Greptile-Auslösung bei übersprungenem PR
├── guard-cli-test-helper.ts          # spawnSync-Rahmen der Guard-CLI-Tests
├── oscal-domain-bridge.mjs           # Node-Brücke in src/domain/ mit @/-Auflösung
├── oscal-schema-vendor.mjs           # Ablageort-Vertrag der gepinnten Schemas
├── pr-documentation-contract.mjs     # Dokumentationsvertrag im PR-Body
├── profileResolutionCorpusOracle.ts  # Vergleichsorakel des Bauzeitlaufs
├── regularFileRead.mjs               # Symlink-sicheres Lesen regulärer Dateien (async und sync)
├── release-prepare.mjs               # Release-PR aus einem Vorbereitungsbranch
├── review-policy.mjs                 # Generator, Drift-Guard und CLI der Review-Policy
├── review-policy.rules.mjs           # Regeltabelle der Review-Policy
├── security-guards.mjs               # Upstream-Allowlist (Repo, Pfade, Refs)
├── seoRouteEntries.ts               # Öffentliche Routentitel und sichere statische OG-HTML-Einstiege
├── sonar-token-guard.mjs             # Entscheidet, ob die Sonar-Analyse laufen kann
├── startPagePrerender.ts            # Vorrendern der Startseite in dist/index.html
├── startPageStyles.d.mts            # Typ des Build-Einstiegs für das Startseiten-CSS
├── startPageStyles.mjs              # Inline-CSS und Asset-Verweise für dist/index.html
├── sync-oscal-content-oracle.mjs     # Wartungssync des NIST-Orakelkorpus
├── sync-oscal-schemas.mjs            # Wartungslauf der gepinnten OSCAL-Schemas
├── sync-upstream-manifest.mjs        # Manifest-Sync für update-catalog.yml
├── taxonomy-coverage.mjs             # Integrität und Coverage der Taxonomie-Vokabulare
├── transientRetry.mjs                # Gemeinsamer transienter Abruf der Lieferkette
├── upstream-artifacts.mjs            # Tree-Diff, Manifest v2 und Root-Prüfung
├── upstream-corpus-cache.mjs         # Korpus-Cache des Bauzeitlaufs
├── verify-browser-egress.mjs         # Negativläufe des Browser-Egress-Guards
├── verify-catalog-deploy.mjs         # Post-Merge-Deploy bestätigen oder Fallback freigeben
├── verify-documented-versions.mjs    # Toolchain-Vertrag der Browser-Testlane
├── verify-node-version.mjs           # .nvmrc gegen engines.node und gegen Versionsliterale prüfen
├── verify-oscal-schemas.mjs          # Netzfreie Integritätsprüfung der Schemas
├── verify-upstream-oscal.mjs         # Gepinnter go-oscal-Korpuslauf
├── verifyDeployment.mjs              # Prüfbefehl für eine Live-Datei gegen das attestierte Manifest
├── visual-regression.mjs            # Visuelle Regression im gepinnten Playwright-Container
├── vitest.corpus.config.ts           # Vitest-Lane des Bauzeitlaufs
├── vocabulary-utils.mjs              # CSV-/Namespace-Hilfsfunktionen
└── workflowDefinitions.mjs           # Gemeinsame Sammlung der Workflow- und Action-Definitionen

.github/                          # GitHub-Konfiguration
├── actions/                          # Composite Actions
│   ├── fetch-pinned-catalog/             # Gepinnte Snapshot-SHA lesen und Katalog holen
│   └── setup-node-env/                   # Node aus .nvmrc plus npm ci --ignore-scripts
├── workflows/                        # GitHub-Actions-Workflows
│   ├── backmerge-main-to-develop.yml     # Übernahme-PR main → develop
│   ├── cherry-pick-prepare.yml           # Cherry-Pick-PR develop → main
│   ├── ci.yml                            # PR-Metadatenverträge (documentation-contract, catalog-sync-guard)
│   ├── deploy.yml                        # GitHub Pages Deployment
│   ├── greptile-review-nudge.yml         # Greptile-Auslösung bei übersprungenem PR
│   ├── release-prepare.yml               # Release-PR aus einem Vorbereitungsbranch
│   ├── sonar.yml                         # SonarQube-Analyse des Push-Pfads auf main und develop
│   ├── update-catalog.yml                # Automatischer Katalog-Sync
│   ├── validate.yml                      # Vollständige Verifikations- und Build-Lane (validate, sonarqube)
│   └── verify-catalog-merge.yml          # Post-Merge-Prüfung und Deploy-Fallback
├── dependabot.yml                    # Dependabot-Update-Gruppen
├── pull_request_template.md          # PR-Vorlage mit Dokumentationsvertrag
├── zizmor.version                    # Gepinnte zizmor-Version des Workflow-Audits
└── zizmor.yml                        # Audit-Konfiguration von zizmor im Job validate

upstream-manifest.json            # Gepinnter Upstream-Snapshot (Manifest v2)
.nvmrc                            # Einzige Quelle der Node-Version (gegen engines.node geprüft)
```

## Datenfluss

```
BSI GitHub Repository
(BSI-Bund/Stand-der-Technik-Bibliothek)
  • OSCAL-Artefakte verschiedener Root-Typen
  • alle direkten CSVs der registrierten Namespace-Collection
  • vollständige Read-only-Trees der überwachten Upstream-Wurzeln
        │
        ▼
npm run fetch-catalog → scripts/fetch-catalog.mjs
• Abruf über die GitHub-API mit Retry bei transienten Fehlern
• Snapshot-Pinning: BSI_SNAPSHOT_SHA aus upstream-manifest.json
• sourceRegistry: einzige Ingestion-Quelle für Pfad, Root-Typ, Lifecycle und
  erwartete oscal-version je Produktartefakt
• companion-artifacts.mjs: jede weitere .json-Datei der Monitoring-Wurzeln ist
  ein Begleitartefakt; Root-Typ aus dem Dokument, Lifecycle aus Wurzel-,
  Versions- und Schemaprüfung (preview / blocked-by-upstream)
• oscalVersionMatrix: fail-closed Schemaauswahl über Root-Typ × oscal-version;
  fehlende, nicht gepinnte oder unmögliche Version bricht den Lauf ab
• Security-Guards: nur erlaubtes Repo, erlaubte Hosts, Pfade und Refs
• draft-Produktartefakte und Begleitartefakte werden transient geprüft, nicht ausgeliefert
• catalogLineage.mjs projiziert für jedes registrierte Profil die Kette
  Import-Fragment → back-matter.resource → rlinks.href relativ zum Profilpfad
  → Dokument desselben gepinnten Trees
• jeder supported Katalog und die direkten Namespace-CSVs → JSON + Provenance
• Manifest v2 bindet Register- und Begleitmetadaten, Git-Blob-SHA und Content-SHA-256
• Korpus-Cache (gitignoriert, `.cache/upstream-corpus/` + Begleitmanifest)
  versorgt den Bauzeitlauf der Profile Resolution mit den Lineage-Dokumenten
  (Profile sowie Quell- und Anwenderkataloge); die Korpus-Suite prüft die
  Vollständigkeit hart gegen das Begleitmanifest
        │
        ▼
public/data/  (Dateimenge aus dem Quellregister abgeleitet)
• catalog.json                    (Einstiegskatalog, OSCAL-JSON)
• catalog-metadata.json           (Provenance + Integrity des Einstiegs)
• catalog-<catalogKey>.json       (je weiterem supported Katalog)
• catalog-<catalogKey>-metadata.json
• vocabularies.json               (Offizielle BSI-Vokabulare)
• upstream-sources-metadata.json  (Vokabular-Provenance + Manifest v2 + Lineage-Projektion)
        │
        ▼
Profile Resolution (deterministisch)
• Plan: Importgraph (Zyklus/Versions/Root-Prüfungen) → DAG-sichere Postorder
• Selektion je Import, danach Merge (combine use-first/keep, flat/as-is/custom
  mit insert-controls/order) und Modify (set-parameter, alters) in der
  Reihenfolge Import → Merge → Modify
• Ergebnis ausschließlich über `createOscalDerivedGraph()`; laufendes
  Arbeits- und Ausgabebudget mit monotonen Zählern und Prüfung VOR Operation
  und Allokation (siehe unten)
• jedes Zwischen- und Endergebnis durchläuft fail-closed dieselbe Objekt-,
  Root-, Versions- und Schema-Pipeline wie lokale Klasse-2-Dokumente
• Orakel: BSI- und NIST-Referenzdokumente plus synthetische Fixtures
  (`scripts/profileResolutionCorpusOracle.ts`, `profileResolutionNistOracle`-Tests)
        │
        ▼
CatalogContext (Einstiegskatalog eager, weitere bedarfsgerecht)
├─ Katalog: loadCatalogArtifacts()
│  • fetchCatalogBuffer()    → ArrayBuffer
│  • verifyArtifactIntegrity() → VerificationResult
│  • parseCatalogInWorker()  → CatalogDocument { source, context, view }
│                               source = unveränderter Quellgraph,
│                               view   = kataloggescopter, angereicherter Catalog
│  • catalogReferenceProjection.ts projiziert aufgelöste, kataloggescopte
│    Ziele in Control.links der View; der Quellbaum wird dafür nur einmal
│    indiziert. Der Resolver führt kein I/O aus.
└─ Vokabulare: fetchCatalogWithBuffer() → { buffer, text }
   • buildVocabularyRegistry()
   • fetchVocabularyProvenance() + verifyArtifactIntegrity()
        │
        ▼
Feature-Komponenten und Hooks
• useFilteredControls()      → gefilterte Steuerungen
• useSearch()                → FlexSearch-Volltextsuche mit kataloggescoptem LRU-Cache
                               (`MAX_SEARCH_CACHE_ENTRIES = 3`) plus exaktem
                               Kennungsindex im selben Cache-Eintrag (siehe docs/FILTERING.md)
• resolveControlVocabularies() → Vokabular-Auflösung
```

### Klasse-2-OSCAL-Eingang

Lokale Klasse-2-Dokumente benutzen den Katalogfluss nicht. `src/adapters/oscalImportGate.ts` ist ihr einziger Anwendungseinstieg: Er kopiert `ArrayBuffer` oder `Uint8Array` nur für die Übertragung und startet `src/workers/oscalImport.worker.ts` als Modul-Worker. Der Main-Thread dekodiert, parst oder interpretiert die Bytes nicht.

Der Worker akzeptiert nur Nachrichten mit leerem Origin oder seiner eigenen Origin. Ein explizit fremder Origin beendet das Protokoll vor der Auswertung von `event.data` mit genau einem `failure`-Frame; ein laufender Stream wird verworfen und jede Folgenachricht bleibt ohne Antwort. Das Gate meldet dafür `OSCAL_IMPORT_WORKER_FAILURE`, statt auf den Timeout zu warten.

Nach der Größenkontrolle läuft im Worker die feste Reihenfolge aus dem [OSCAL-Validierungsvertrag](./OSCAL_VALIDATION.md): Bytelimit, fataler UTF-8-Decoder, Duplicate-Member-Scanner, `JSON.parse` — und ab dort die gemeinsame objektorientierte Prüfkette (`src/domain/oscalObjectPipeline.ts`) mit Stufen aus Herkunfts-, Struktur-, Tiefen-, Knoten- und Base64-Durchlauf sowie Stufe 3 als Schema-Validierung. Das Bytelimit greift bereits vor Worker-Erzeugung und Transferkopie. Das Ergebnis ist entweder ein vollständiger Root-Envelope mit explizitem `class-2-local-user`-Kontext oder genau eine redigierte Diagnose. Der Worker führt keine Dateisystem-, Telemetrie- oder URL-Operation aus; sein einziger Netzbezug ist der Modulabruf des Schema-Chunks derselben Origin (siehe unten). Nach seiner Antwort beendet ihn der Adapter; bleibt eine Antwort aus, beendet der Adapter ihn nach 30 Sekunden (`CLASS_2_IMPORT_WORKER_TIMEOUT_MS = 30_000`) fail-closed mit einer redigierten Worker-Diagnose.

Stufe 3 prüft mit `ajv` 8.20.0 gegen das gepinnte NIST-Schema der von Stufe 2 gewählten Matrixzelle. Die Schemabytes liegen eingecheckt unter `schemas/oscal/` und werden über `src/domain/oscalSchemaBundle.ts` je Zelle in einen eigenen Chunk gebaut. Zur Laufzeit lädt der Worker genau einen davon nach — den der ausgewählten Zelle, als Modul **derselben Origin** wie die Anwendung. Weder das Release-Asset auf `github.com` noch die `$id`-Domain `csrc.nist.gov` wird angefragt; ein Browsertest prüft das über das Egress-Orakel. Vite baut den Modul-Worker über `worker.format: 'es'` als ES-Modul, damit nicht alle Schemas in einer Worker-Datei liegen.

Die Anwendung besitzt keine Dateiauswahl und keine Bearbeitungsoberfläche für eigene Dokumente. Der Klasse-1-Katalogladepfad verwendet die Integritätskette aus [INTEGRITY.md](./INTEGRITY.md).

`src/adapters/workspaceStore.ts` öffnet auf ausdrücklichen Aufruf die IndexedDB-Datenbank `gspp-workspace` in Speicherversion 7 mit den Stores `methodikScopes`, `verbuende`, `documents`, `drafts`, `bindings`, `reviewTrail`, `reviewBaseline` und `workspaceMeta`. Die optionale `scopeId` in der Verbundzeile verbindet einen Verbund mit seinem Anwendungsbereich, das optionale `requirementPackage` mit seinem aktiven Anforderungspaket. Der Workspace-Port stellt Scope-Lesen und atomare Schreiboperationen für Anwendungsbereiche, ihre Abgrenzung und Zuordnungen bereit; Kontexteinträge schreibt `WorkspaceStore.saveScopeItem()`. Das Gesamtbackup sichert beide Stores gemeinsam. Die Domänentypen liegen in `src/domain/workspaceModel.ts`; `LocalId`, `VerbundId` und `ScopeId` besitzen getrennte `unique symbol`-Phantommarken. Klasse 1 besitzt dort keinen Inhaltsspeicher; Bindungen enthalten ausschließlich `artifactKey`-Verweise. Der Adapter bietet atomare Schreiboperationen mit `savedAt`-Konfliktprüfung für Dokumente und Entwürfe, Prüfpunkte und Workspace-Entscheidungen, Verbund- und Dokumentlöschung, Backup und Wiederherstellung. Unbekannte Lösch-IDs melden `WORKSPACE_DOCUMENT_NOT_FOUND` oder `WORKSPACE_VERBUND_NOT_FOUND`. `src/adapters/workspaceBackup.ts` startet für die Wiederherstellung einen eigenen Modul-Worker; enthaltene Dokumente außerhalb des Zustands `draft` durchlaufen dort einzeln die Klasse-2-Kette `processClass2OscalBytes()`, und das geprüfte Bündel kehrt in quittierten Fragmenten zurück. Speicher-Schema, Ressourcenlimits, Versionswechsel, Export- und Löschgrenzen stehen in [PERSISTENCE.md](./PERSISTENCE.md).

Der separate Sync-Pfad (`scripts/sync-upstream-manifest.mjs` mit `scripts/upstream-artifacts.mjs`) vergleicht die vollständigen normalisierten Trees des bisherigen und des neuen Snapshots. Neue nicht registrierte Pfade werden als `unclassified` gemeldet, ohne ihren Blob zu fetchen oder sie auszuliefern.

### Laufendes Budget der Profile Resolution

Die abschließende Objektprüfung sieht nur das fertige Ergebnis — weder verbrauchte Arbeit noch aufgebauten Zwischenzustand. Für eine von einem lokalen Klasse-2-Dokument gesteuerte Ableitung läuft deshalb zusätzlich ein Budget während der Ableitung. Umgesetzt in `src/domain/profileResolutionBudget.ts`.

**Eigentum.** Genau eine Budgetinstanz je Lauf, nach unten durchgereicht. Kein Modulzustand, kein globaler Zähler, keine Wiederverwendung über Läufe. Die öffentliche Signatur trägt weder einen Grenzwert- noch einen Disable-Parameter.

**Zwei Achsen.** Das Ausgabebudget zählt **kumulativ erzeugte** Knoten — emittierte Ausgabeknoten und die Container des Zwischenzustands, den Merge und Modify vor der Emission anlegen —, die größte je begonnene Tiefe und die kumulative `base64`-Größe. Container heißt Objekt **und** Liste. Nicht gebucht werden die kurzlebigen Lesekopien der Traversierung — sie stehen auf der Arbeitsachse, wo derselbe Aufruf die Elementzahl vorab bucht. Entfernen senkt keinen Zähler. Das Arbeitsbudget zählt deterministische Schritte, keine Wall-Clock-Zeit. Der geschlossene Satz der sechs Kategorien (`import-edge`, `selector-compare`, `glob-state`, `merge-step`, `alter-target-lookup`, `alter-candidate`) deckt jede potenziell wachsende Operation in Selektion, Merge, Modify und Emission ab. Die Grenze gilt über die **Summe** aller Kategorien; `usage().workUnitsByCategory` schlüsselt sie zusätzlich auf.

**Unveränderliche Produktionsgrenzen.** Die Arbeitsgrenze steht als `WORK_UNIT_LIMIT` in `src/domain/profileResolutionBudgetLimits.mjs`. Die Ausgabegrenzen sind dieselben Werte, die die Postcondition prüft, und kommen unverändert aus `CLASS_2_IMPORT_LIMITS`. `src/domain/profileResolutionBudget.enforcement.test.ts` prüft am öffentlichen Resolver, dass ein Profil mit leerer Ausgabe an der Arbeitsgrenze abbricht und jede der sechs Kategorien gebucht wird; Werte und prüfende Tests stehen im [OSCAL-Validierungsvertrag](./OSCAL_VALIDATION.md).

**Abbruchfluss.** Die Zählmethoden werfen; der Wurf verlässt den Lauf an genau einer Fangstelle. Dort wird ein Budgetabbruch zu seiner bereits redigierten Diagnose und jede andere Ausnahme zu einem redigierten Projektfehler ohne Rohtext und ohne Stapel. Weder ein Teilergebnis noch ein Builder-Handle verlässt den Lauf.

**Zwei Vertrauensklassen, getrennt geführt.** `trustClass` ist unveränderlich `class-2-local-user`, `controllingTrustClass` ist die Klasse des **steuernden** Profils. Sie steuert keinen Grenzwert; das Budget läuft in jedem Lauf identisch. Bei ausschließlich Klasse-1-Eingaben ist das Budget ein Reliability-Hardstop, bei einem lokalen Klasse-2-Steuerdokument die Sicherheitskontrolle.

## Zustandsverwaltung

Die Anwendung verwendet React Context für den globalen Zustand:

### CatalogContext (`src/state/CatalogContext.tsx`)

Zentraler Provider, der eine **Katalogsammlung** hält. Der Einstiegskatalog aus dem Quellregister wird beim Mounten geladen; jeder weitere ausgelieferte Katalog erst, wenn eine Route ihn auswählt. Vokabulare und Einstiegskatalog gehen gemeinsam in einer Transition (`startTransition`) in den Zustand über; React rendert die erste Katalogansicht damit in Zeitscheiben.

Zusätzlich lädt `loadCatalogDirectory()` aus `src/state/catalogArtifacts.ts` parallel ausschließlich die Metadaten aller unterstützten Kataloge. `catalogDirectory` stellt je Eintrag `{ catalogKey, title, controlCount?, targetAudience?, implementsNorm? }` bereit, unabhängig vom Laden der Katalogdaten. `scripts/fetch-catalog.mjs` übernimmt die Kontrollzahl aus der rekursiven Prüfung der Kontrollidentitäten sowie `targetAudience` und `implementsNorm` unverändert aus den Katalog-Eigenschaften `scope_target_audience` und `scope_implements_norm`. Das Verzeichnis übernimmt nichtnegative, sichere ganze Zahlen als Kontrollzahl und nicht-leere Strings als Zielgruppe und Norm. Sobald ein Katalog geladen ist, liefert dessen Katalogansicht die Kontrollzahl. Gültige Norm- und Zielgruppenangaben der zum Katalog geladenen Metadaten ergänzen oder aktualisieren den Verzeichniseintrag. Wechselt der Deskriptor eines bereits angeforderten Katalogs, startet der Provider einen neuen Ladevorgang und verwirft späte Antworten des vorherigen. Jeder beantwortete Metadaten-Eintrag wird sofort veröffentlicht; langsame oder hängende Anfragen verzögern verfügbare Titel anderer Kataloge nicht. Bis zur Antwort und bei fehlenden oder ungültigen Titel-Metadaten gilt der `catalogKey` als Fallback; Registry-Anzeigenamen werden nicht verwendet. Der Upstream-Titel bleibt unverändert. Für den aktiven geladenen Katalog hat der Dokumenttitel Vorrang. Der Effekt ignoriert veraltete Antworten nach einem Wechsel der Deskriptoren oder Unmount; Ergebnisse bleiben an ihre Deskriptormenge gebunden. Das Verzeichnis übernimmt je Metadaten-URL eine gerade laufende Anfrage der Integritätsprüfung, nie umgekehrt: `CatalogProvider` hält für seine Lebensdauer eine Instanz von `createProvenanceRequests()` und übergibt deren `join` an `loadCatalogDirectory()` und deren `start` an beide Aufrufe von `loadCatalogArtifacts()` (Einstiegs- und Nachladepfad). `start` fragt immer neu an und führt die Anfrage als laufende Anfrage der URL, `join` übernimmt diese oder fragt selbst an. Ergebnisse werden nicht aufbewahrt; nach Abschluss oder Ablehnung wird neu angefragt. `loadCatalogArtifacts()` startet Katalogbytes und Metadaten gemeinsam. Weil der Effekt des Einstiegspfads vor dem Verzeichnis-Effekt läuft, teilen beide beim Start eine Anfrage auf `catalog-metadata.json`. Ein später geöffneter Katalog lädt seine Metadaten zusammen mit seinen Bytes neu, auch wenn die Verzeichnisanfrage für ihn noch läuft, und prüft die Bytes deshalb nie gegen eine vor ihnen gestartete Anfrage; bei einem Direktaufruf eines weiteren Katalogs gehen dessen Metadaten so zweimal über die Leitung. Bytes und Metadaten sind dabei zwei unabhängige Anfragen; wechselt die Auslieferung zwischen ihren Antworten, ergibt der Hashvergleich `class-1-unverified-public`.

Schlägt der Abruf oder das Lesen der Katalogbytes fehl, bricht `loadCatalogArtifacts()` seine Metadatenanfrage über ein eigenes `AbortSignal` ab und erhält den ursprünglichen Katalogfehler. Dasselbe gilt, wenn nach dem Bytes-Abruf bereits ein Abbruch des Ladevorgangs erkannt wird. `start` reicht das Signal an den Metadaten-Fetch weiter. Das mitlesende Verzeichnis fällt bei einem Abbruch für diesen Eintrag auf den Schlüssel zurück; eine ältere, eigenständig gestartete Verzeichnisanfrage bleibt davon unberührt. Die laufende Anfrage wird nach ihrer Ablehnung freigegeben, sodass ein späteres `join` neu anfragt.

Sammlungsbezogene Felder:

- `catalogs` — `ReadonlyMap<CatalogKey, LoadedCatalogState>` aller angeforderten Kataloge. Jeder Eintrag trägt sein eigenes Dokument, seine eigene Provenance, sein eigenes Verifikationsergebnis und seinen eigenen Fehlerzustand.
- `entryCatalogKey` — der ausgezeichnete Einstiegskatalog
- `activeCatalogKey` — der aktuell ausgewählte Katalog
- `selectCatalog(catalogKey)` — wählt einen ausgelieferten Katalog aus und stößt ihn bei Bedarf an. `AppShell` ruft das aus dem Routen-`catalogKey` auf.
- `requestCatalog(catalogKey)` — lädt einen ausgelieferten Katalog, ohne die Auswahl zu ändern, je Katalog höchstens einmal. Die Profile-Station fordert damit die BSI-Kataloge ihrer Importziele an.
- `retryCatalog(catalogKey)` — wiederholt den Ladepfad eines Katalogs mit Fehlerzustand: setzt den Fehler zurück und startet genau einen neuen Request. Ohne Fehler oder während eines laufenden Requests bleibt der Aufruf wirkungslos. Der Fehlerzustand in `CatalogBrowser` bietet dafür „Erneut versuchen“.

Projektionen des **aktiven** Katalogs:

- `catalogDocument` — Katalogdokument mit unverändertem Quellgraph (`source`), explizitem Ableitungskontext (`context`) und Projektion (`view`). Siehe [DOMAIN_MODELS.md](./DOMAIN_MODELS.md).
- `catalog` — angereicherter Katalog (Practices, Topics, Controls); identisch mit `catalogDocument.view`
- `provenance` — Provenance-Metadaten vom Build-Zeitpunkt
- `verification` — Integritätsprüfungsergebnis
- `vocabularyRegistry` — Registry der offiziellen BSI-Vokabulare
- `vocabularyProvenance` — Vocabulary Provenance Metadaten
- `vocabularyVerification` — Vocabulary Integritätsprüfung
- `loading` — Ladezustand
- `error` — Fehlermeldung

### WorkspaceContext (`src/state/WorkspaceContext.tsx`)

`WorkspaceProvider` steht in `src/main.tsx` neben `CatalogProvider` und hält den Zustand des Arbeitsbereichs. Der Speicher öffnet erst, wenn `useShellArea()` beim ersten Betreten des Bereichs `activate()` aufruft; `WorkspaceStore` und die Verbundansicht laden als eigene Chunks, der Katalogpfad lädt beide nicht. Der Provider hält die Verbundliste, die nach Namen sortierten Anwendungsbereiche (`scopes`; ein bestätigtes `createScope` oder `renameScope` übernimmt den geschriebenen Datensatz sofort, ein zweiter `createScope`-Aufruf mit dem Namen einer laufenden Anlage wartet deren Ergebnis ab; `pendingScopeWrite()` liefert den laufenden Schreibvorgang je Schlüssel von `scopeDrafts`, und ein nach Routenwechsel neu aufgebautes Anlage- oder Umbenennen-Formular bleibt mit gesperrtem Speichern, Abbrechen und Escape, bis dessen Ergebnis vorliegt; eine bestätigte Anlage öffnet die Übersicht des Anwendungsbereichs nur, wenn beim Abschluss des Schreibvorgangs keine andere Navigation läuft oder angehalten ist und der Router noch auf der Route der angezeigten Anlageansicht steht (`router.state.navigation.state` aus dem Data-Router-Kontext ist `idle`, jeder Eintrag in `router.state.blockers` ist `unblocked` und `router.state.location.key` gleich dem zuletzt von der Anlageansicht gerenderten `useLocation().key`), sonst schließt die noch angezeigte Anlageansicht, außer ihr Feld enthält einen während des Speicherns getippten anderen Namen; `scopesFailed` meldet, dass der letzte Bestandslauf die Anwendungsbereiche nicht lesen konnte), die Ansicht des Verbunds aus der Route (`loadVerbundView()` in `src/state/workspaceVerbundView.ts`: Envelopemetadaten, `metadata.title`, Kanten und Diagnosen aus `buildWorkspaceGraph()`, abgeleitet von `deriveVerbundView()` im Modul-Worker `src/workers/profileWorkbench.worker.ts`; die Quellgraphen werden danach entlassen), die benannten Speichermeldungen, die Autosave-Registrierung (`registerAutosave`, `flushAutosaves`) und die Dokumentoperationen der Stationen (`documents`, `src/state/workspaceDocuments.ts`: `addDocument`, `getDocument`, `getDraft`, `listBindings`, `saveDocument`, `autosaveDraft`, `setBinding`, `deleteDocument` des Speichers sowie `analyzeProfile` und `checkProfileSchema`). Jeder Schreibvorgang außer `autosaveDraft` läuft über den Speicher und lädt Liste und Ansicht danach neu; `autosaveDraft` schreibt nur den Entwurf, den die Verbundansicht nicht liest. Importziele ungespeicherter Profil-Importe (`importTargets`), offene Umbenennungen (`renameDrafts`) und offene Namen zu Anwendungsbereichen (`scopeDrafts`: Bereichsumbenennung je `scopeId`, Bereichsanlage unter `NEW_SCOPE_DRAFT` und Verbundanlage unter `scopedVerbundDraftKey(scopeId)`) und offene Abgrenzungsentwürfe mit ihrem Vergleichsstand (`boundaryDrafts` je `scopeId`) hält der Provider nur im Arbeitsspeicher des Tabs; das explizite Speichern schreibt die Importziele als Bindungen. Für die Wiederherstellung stellt der Provider `exportVerbundBackup`, `previewRestore`, `restoreBackup`, `pendingRestoreInputs` und `discardRestoreInput` bereit; nach erfolgreichem Restore verwirft er die Sitzungseingaben und die geladene Ansicht des ersetzten Bereichs (`docs/PERSISTENCE.md` §11). Aus den geladenen Katalogen leitet der Provider `catalogDelivery` ab (`src/state/workspaceCatalogSession.ts`): je `artifactKey` den Manifest-Commit und das Ergebnis der Hashprüfung; Verbundansicht und Profilanalyse bestimmen daraus den Bindungszustand jedes Dokuments (`docs/PERSISTENCE.md` §2). nach dem Löschen eines Verbunds verwirft der Provider dessen Ansicht. Scheitert das Öffnen, gilt die Verbundansicht als `failed` und zeigt die Meldung mit „Neu laden“.

Bindungen auf BSI-Artefakte löst der Dokumentgraph gegen die Kataloge auf, die `CatalogContext` bereits geladen hat: Der Provider übergibt Quellgraphen von Katalogen mit `lifecycle: 'supported'` und bestandener Hashprüfung (`verification.valid`) lesend als Klasse-1-Artefakte, und `loadVerbundView()` reicht nur die weiter, auf die eine Bindung des Verbunds zeigt. Nichts davon gelangt in den Speicher. Passt der Verweis zu einer Bindung auf einen nicht geladenen oder nicht verifizierten Katalog, erscheint die Kante als „BSI-Katalog in dieser Sitzung nicht geladen“; ihre Graphdiagnose `OSCAL_GRAPH_TARGET_NOT_FOUND` entfällt in Kante und Diagnoseliste, ebenso die gleichlautende Diagnose der Profilauflösung. Eine veraltete (`OSCAL_WORKSPACE_BINDING_STALE`) oder mehrdeutige Bindung bleibt ein Fehler, auch wenn ihr Ziel ein nicht geladener Katalog ist.

Die Meldungen leitet `src/state/workspaceNotices.ts` aus den Speicherdiagnosen ab: `WORKSPACE_SCHEMA_NEWER` (aus `schemaStatus()` beim Öffnen oder aus einem Schreibversuch) setzt die Schreibsperre, Lesen und „Sicherung exportieren“ bleiben bedienbar. Kann `schemaStatus()` die Version nicht lesen, sperrt der Provider das Schreiben ebenfalls und meldet „Speicher nicht verfügbar“; „Neu laden“ fragt `schemaStatus()` dann erneut ab und gibt das Schreiben erst bei bestätigter Version frei. Eine Schreibsperre durch `WORKSPACE_SCHEMA_NEWER` hebt „Neu laden“ nicht auf. `WORKSPACE_QUOTA_EXCEEDED` meldet einen erschöpften Speicher, eine Belegung ab `QUOTA_WARNING_RATIO` (80 %) laut `estimate()` die Quota-Vorwarnung; beide bieten den Export an. `WORKSPACE_SAVE_CONFLICT` meldet eine Änderung aus einem anderen Tab mit „Neu laden“, das Liste und Ansicht neu liest; nach einem gescheiterten Öffnen versucht „Neu laden“ das Öffnen erneut.

### Startup-Parsing im Modul-Worker

`catalogArtifacts.ts` startet den Parser-Worker zusammen mit den Anfragen für Katalogbytes und Metadaten, sodass sein Skript lädt, während der Katalog unterwegs ist; endet der Ladevorgang vor dem Parsen, beendet er den Worker. Nach der Hashprüfung überträgt `catalogArtifacts.ts` den `ArrayBuffer` per Transfer (ohne Kopie) an diesen Worker. Dort dekodiert und parst der Worker den Katalog, führt Root-Dispatch und Link-Projektion aus und gibt das strukturklonbare `CatalogDocument` zurück. Angenommen wird eine Antwort nur, wenn Request-ID, `catalogKey` und Vertrauensklasse zur Anfrage passen. Parse- und Root-Type-Fehler bleiben als verständlicher Ladefehler am betroffenen Katalog sichtbar. Nur ohne `Worker`-API bleibt der gleiche Parser als Fallback im Main Thread; `catalogParseWorker.ts` lädt ihn dann per `import()` als eigenen Chunk, sodass der Hauptchunk die Parser- und Adaptermodule nicht enthält. Kann ein vorhandener Worker nicht starten oder fehlschlägt er, bleibt dies ein sichtbarer Katalog-Ladefehler; nach dem Transfer gibt es keinen stillen Main-Thread-Fallback.

## Anwenderkataloge sind fachlich getrennt

Die App liefert mehrere BSI-Anwenderkataloge aus. Jeder ist ein **eigenständiges OSCAL-Dokument** mit eigener `uuid`. Ausgeliefert wird, was im Quellregister `lifecycle: 'supported'` trägt.

Daraus folgen vier Regeln, die der gesamte Katalogpfad einhält:

**1. Gleiche Control-IDs sind erwartbar, nicht fehlerhaft.** `control/@id` ist nur innerhalb seines Katalogs eindeutig. Zwei aufgelöste Kataloge aus demselben Quellbestand teilen sich deshalb regelmäßig Control-IDs — am gepinnten Snapshot kollidieren 82 der 83 Controls des Lieferkettenkatalogs mit dem Grundschutz++-Katalog (Ausnahme: `KONF.2.4.2`). Eine Kollision wird **nie** als Fehler gemeldet. Unterschieden wird ausschließlich über den `catalogKey`: Lookups laufen über `ControlRef = { catalogKey, controlId }` (`src/domain/controlRef.ts`), jeder Katalog hält seine eigene `controlsById`-Map, und es findet keine Zusammenführung oder katalogübergreifende Verlinkung statt.

**2. Keine gemeinsamen Props oder Taxonomien.** Der vorgefundene `ns` wird unverändert übernommen — einschließlich seines Fehlens; es wird kein projekteigener Namensraum vergeben und kein fremder normalisiert. Der Lieferkettenkatalog führt auf Controls nur `alt-identifier` (ohne `ns`), `sec_level`, `effort_level` und `tags`. Die Schutzziel-Props (`confidentiality`, `integrity`, `availability`, `authenticity`), `threats` und `label` fehlen dort vollständig und werden weder angezeigt noch als fehlend bemängelt.

Die WLAN-Kataloge des BSI ergänzen auf jedem Control die offenen Props `Taxonomy-L1` bis `Taxonomy-L4`. Der Adapter projiziert ausschließlich diese exakten Namen in Ebenenreihenfolge und erhält `name`, `value` und den optionalen Originalwert von `ns`. Ein Platzhalter-Namensraum (`isPlaceholderNamespace`, `src/domain/placeholderNamespace.ts`) trägt kein Verhalten, und `Taxonomy-Mapping-Rationale` wird nicht als zusätzliche Ebene erfunden.

**3. Referenzen bleiben Daten bis zur bewussten Navigation.** Der originale `link.rel`-Wert wird erhalten; `reference` ist der einzige im Catalog-Modell dokumentierte Wert, offene Tokens wie `related` bleiben als benutzerdefiniert sichtbar. Externe `resource.rlinks[].href` sind nur bei einer syntaktisch gültigen absoluten HTTPS-URL klickbar. Der Resolver führt kein I/O aus. Ohne deklarierten `media-type` gibt es weder Vorschau noch Content-Sniffing; Dateiendungen sind keine Medienaussage.

**4. Optionale Identifikatoren erzwingen kein Routing.** `group.id` ist in OSCAL 1.1.3 optional, `part` verlangt nur `name`, und ein Katalog ganz ohne `groups` und `controls` ist schema-valide. Eine Gruppe ohne `id` bleibt vollständig sichtbar, ist aber **nicht adressierbar**: sie erzeugt weder Route noch Anker, und ein aktiver Gruppen- oder Praktik-Filter trifft sie nie. Ein leerer Katalog erzeugt einen Empty State, keinen Fehler — der Empty State gilt aber nur, wenn **weder** `groups` **noch** `controls` vorhanden sind. `catalog.controls` steht im Schema gleichberechtigt neben `groups`; solche Root-Controls gehören zu keiner Gruppe, werden ohne `groupId` und `practiceId` geführt und bleiben über ihren kanonischen `altIdentifier` adressierbar.

Die Vokabular-Membership wird aus **allen** ausgelieferten Katalogen abgeleitet (`scripts/fetch-catalog.mjs`); alle Namensräume stammen aus demselben Snapshot und durchlaufen dieselbe Hash-Prüfung. Die Topic- und Practice-Coverage-Baselines (`scripts/taxonomy-coverage.mjs`) bleiben auf den Einstiegskatalog bezogen: Sie fordern `orphanCsvEntryCount === 0`. Für einen Teilmengenkatalog wie Lieferkettensicherheit ist diese Bedingung strukturell nicht erfüllbar, weil er nur einen Teil der Themen nutzt.

## Routing

Die Anwendung verwendet den Data-Router von React Router (`createBrowserRouter`, `RouterProvider` aus `react-router/dom`) mit pfadbasierten URLs. Die Routentabelle steht in `src/app/appRoutes.tsx`: `AppShell` ist die Layoutroute, ihr `<Outlet />` in `<main>` zeigt die Seite (siehe Route- und Chunk-Vertrag). Das `basename` wird aus `import.meta.env.BASE_URL` abgeleitet (`src/main.tsx`), sodass die App unter der per `BUILD_BASE` gesetzten Deployment-Basis funktioniert; der Production-Build liegt am Domain-Root `/`.

Das Vite-Plugin `github-pages-spa-fallback` (`vite.config.ts`) erzeugt beim Build statische HTTP-200-Einstiege unter `dist/<route>/index.html`. Es gilt nur für den Build (`apply: 'build'`), weil Vite `closeBundle` auch beim Schließen von Dev-Server und Vitest aufruft. Die festen Inhaltsrouten (`/suche`, `/vokabular`, `/about`, `/datenschutz`, `/impressum`, `/lizenzen`) stammen aus der gemeinsamen Titeltabelle `STATIC_CONTENT_TITLES` in `scripts/seoRouteEntries.ts`; Katalogeinstiege und deren adressierbare Praktiken, Themen und Kontrollen stammen ausschließlich aus den von `listSupportedCatalogs()` ausgelieferten öffentlichen Katalogen. Der Helfer prüft die Katalogbytes gegen ihre Integritätsmetadaten, verarbeitet sie mit `parseCatalog()` und verwendet dieselben URL-Builder wie die App. Die Node-Brücke (`scripts/oscal-domain-bridge.mjs`) löst beim Laden dieser TypeScript-Module den Projektalias auf, bevor Vite selbst seine Konfiguration geladen hat.

Jeder HTML-Einstieg enthält einen inhaltsbezogenen `og:title`, einen Browser-Titel, eine Meta-Beschreibung und genau einen Canonical-Link. Canonical und `og:url` verwenden dieselbe absolute HTTPS-Adresse aus Production-Origin, normalisierter Deployment-Basis (`BUILD_BASE`) und kodiertem Routenpfad mit abschließendem Slash. Für die Startseite verwendet `writeSeoRouteEntries` `HOME_OG_TITLE` aus `src/app/pageTitles.ts`, den Browser-Titel „Grundschutz++ Navigator“ und die Meta-Beschreibung aus `index.html`. Die übrigen Browser-Titel ergänzen den jeweiligen `og:title` um ` | Grundschutz++ Navigator`. Die OG-Titel der übrigen Einstiege verwenden den festen Seitentitel, den Katalognamen, `Gruppenname | Katalogname` oder `Kontroll-ID: Kontrolltitel | Katalogname`. Die Trenner stehen als `TITLE_ID_SEPARATOR` und `TITLE_PARENT_SEPARATOR` in `src/app/pageTitles.ts`. `PageTitle` entfernt den statischen Browser-Titel beim App-Start im Layout-Effekt. Die dynamischen Vokabularseiten verwenden den Browser-Titel `<Vokabularname> | Vokabulare | Grundschutz++ Navigator`.

Die Meta-Beschreibungen stammen für feste Inhaltsrouten aus `STATIC_CONTENT_DESCRIPTIONS` und bei Katalogen, Praktiken und Themen aus dem jeweiligen Titel. Themenbeschreibungen enthalten zusätzlich den Titel der zugehörigen Praktik. Kontrollen verwenden `Control.statement`, auf bis zu 160 Zeichen gekürzt. Bei leerem Anforderungstext stehen Kontroll-ID, Kontrolltitel und Katalogname in der Beschreibung. Die Einstiege außerhalb der Startseite enthalten Überschrift und Beschreibung in `#root`. Attributwerte und Text aus den Katalogdaten werden HTML-maskiert. `og:image` und `twitter:image` verweisen auf `og-image.png` unter der Deployment-Basis. `og:image:alt` und `twitter:image:alt` geben die Textzeilen des Bildes als Sätze wieder.

Einstiege für Lazy-Routen enthalten genau ein `modulepreload` auf den Seitenchunk vor `</head>` (siehe Route- und Chunk-Vertrag). GitHub Pages beantwortet einen Routenpfad ohne abschließenden Slash mit 301 auf die Slash-Variante und liefert dort die Routen-HTML aus. `vite preview` bedient `dist/` unter derselben Deployment-Basis wie der Build und bildet diese Weiterleitung mit `trailingSlashRedirect` (`vite.config.ts`) nach.

Query und Fragment erzeugen keine zusätzlichen Dateien und erscheinen nicht in Metadaten; ein Such- oder Filterlink erhält den Kopf seiner Route. Gruppen ohne ID erzeugen keinen Einstieg. Fehlende oder nicht auflösbare unterstützte Daten, Hashabweichungen, Pfad-Ausbruch, Symlinks und kollidierende Ausgabepfade führen vor dem Schreiben der Routendateien zum Fehler. Nach dem Schreiben prüft der Titelvertrag (`scripts/check-seo-titles.mjs`) jede gebaute HTML-Datei mit dem HTML-Parser von jsdom auf genau einen `<title>`-, `og:title`-, Meta-Description- und `og:image:alt`-Treffer ohne Gedankenstrich — erst er sieht das gebaute `dist/`-HTML statt der Quellvorlage. GitHub Pages liefert für Pfade ohne eigene HTML-Datei `dist/404.html` mit HTTP 404 aus. Dazu gehören `/informationsverbuende/` und Unterpfade wie `/informationsverbuende/:verbundId/`. Der Fallback enthält den HTML-Kopf der gebauten Startseite mit Title, Description, Canonical und OG-Angaben und einen leeren `#root`. Die SPA wählt beim Start die Ansicht anhand des aufgerufenen Pfads.

### Sitemap

Beim Build entsteht deterministisch eine UTF-8-kodierte `dist/sitemap.xml` mit XML-Deklaration und dem Namespace `http://www.sitemaps.org/schemas/sitemap/0.9`. Sie enthält genau einmal die absolute kanonische URL der Startseite, der sechs festen Inhaltsrouten und jedes von `listSupportedCatalogs()` gelieferten Katalogeinstiegs — die feste Einstiegs-Positivliste aus `listCanonicalEntryRoutes()`. Die zusätzlichen Gruppen- und Kontroll-HTML-Einstiege erweitern diesen Sitemapvertrag nicht. Origin (`https://gspp-navigator.furater.com`) und Basispfad (`/`) sind die Production-Defaults des Buildvertrags; XML-Sonderzeichen werden escaped. Jede `<loc>` endet mit genau einem Slash; die Startseite entspricht der aufgelösten Deployment-Basis. Geschrieben werden ausschließlich die Pflichtfelder `urlset`, `url` und `loc`. Die manuelle Einreichung in der Search Console liegt beim Projekt-Owner und ist kein Teil des Builds.

Das Build-Plugin schreibt vor dem Prüfsummen-Manifest eine UTF-8-kodierte `dist/robots.txt` mit `User-agent: *`, `Allow: /` und einer absoluten HTTPS-`Sitemap:`-Adresse aus demselben Production-Origin und derselben normalisierten Deployment-Basis wie die Sitemap. Beim Default lautet die Adresse `https://gspp-navigator.furater.com/sitemap.xml`; `BUILD_BASE=/preview` und `/preview/` ergeben beide `https://gspp-navigator.furater.com/preview/sitemap.xml`. Die Datei liegt jeweils am Root von `dist/` und ist durch `SHA256SUMS` gebunden. Bei einer Veröffentlichung unter einem Unterpfad benötigt der Host eine robots.txt am Host-Root; eine robots.txt im Unterpfad steuert das Crawling nicht ([Google: Format and location rules](https://developers.google.com/crawling/docs/robots-txt/create-robots-txt#file)).

Im selben Schritt schreibt das Build-Plugin `dist/.well-known/security.txt` nach [RFC 9116](https://www.rfc-editor.org/rfc/rfc9116) (`buildSecurityTxt()` in `vite.config.ts`, UTF-8, LF): `Contact` mit der privaten Schwachstellenmeldung des Repositorys (`/security/advisories/new`), `Expires` 364 Tage nach dem Build-Zeitpunkt in UTC (`YYYY-MM-DDThh:mm:ssZ`), `Preferred-Languages: de, en`, `Canonical` aus Production-Origin und normalisierter Deployment-Basis (beim Default `https://gspp-navigator.furater.com/.well-known/security.txt`) und `Policy` mit `SECURITY.md` auf `main`. Die Datei ist nicht signiert und durch `SHA256SUMS` gebunden. `Expires` erneuert sich mit jedem Deploy. Bei einer Veröffentlichung unter einem Unterpfad liegt die Datei unter diesem Pfad und nicht am Host-Root `/.well-known/`, den RFC 9116 §3 vorgibt.

Die Quellvorlage `index.html` deklariert vier Inter-Latin-Preloads. `writeSeoRouteEntries` deaktiviert die Preloads für 500, 600 und 700 im gebauten Startseiten-HTML mit `media="not all"`. Die statischen Einstiege unterhalb von `/` laden alle vier Schnitte vor. `HomePage` zeigt Einführung und Projektlink beim ersten Render. Katalogkennzahlen und Praktikenregister folgen unterhalb der Einführung, sobald die Katalogdaten bereitstehen. Unterhalb von `md` hält der Ladeplatzhalter mit `min-h-dvh` den Footer außerhalb des anfänglich sichtbaren Bereichs. Ab `md` gilt `md:min-h-0`. Der Build rendert die Startseite serverseitig (`renderStartPage` in `src/features/home/startPagePrerender.tsx`, im Plugin-Hook `writeBundle` über `scripts/startPagePrerender.ts` geladen) und setzt das Markup in den leeren `#root` von `dist/index.html`. Gerendert wird der Zustand vor jeder Katalogantwort mit den Server-Snapshots der Media Queries, also das mobile Layout, ohne `<title>` und ohne Skript. App-Kopf und Einführung erscheinen damit, bevor das Haupt-JS geladen ist; `createRoot` in `src/main.tsx` ersetzt das Markup beim App-Start vollständig. Der Startseiten-Root enthält außerdem HTML-Links auf alle übrigen Sitemap-Adressen unter der Deployment-Basis.

| Route | Komponente | Beschreibung |
|-------|------------|--------------|
| `/` | HomePage | Startseite |
| `/katalog/:catalogKey` | CatalogBrowser | Katalog-Browser (Liste + Detail) |
| `/katalog/:catalogKey/:groupId` | CatalogBrowser | Practice- oder Topic-Auswahl im Katalog |
| `/katalog/:catalogKey/kontrolle/:altIdentifier` | CatalogBrowser | Kanonische Control-Detailroute |
| `/suche` | SearchPage | Volltextsuche |
| `/vokabular` | VocabularyOverviewPage | Vokabular-Übersicht |
| `/vokabular/:namespaceId` | VocabularyNamespacePage | Vokabular-Namensraum |
| `/about` | AboutPage | Über das Projekt (inkl. Provenance/Integrität) |
| `/datenschutz` | DatenschutzPage | Datenschutzerklärung |
| `/impressum` | ImpressumPage | Impressum |
| `/lizenzen` | LizenzenPage | Lizenzen |
| `/mehr` | — | Redirect auf `/about` |
| `*` | — | 404-Seite |

### Route- und Chunk-Vertrag

Der Kernpfad bleibt im Hauptchunk: `AppShell`, die Startseite, der Katalog-Browser samt allem, was er importiert, die 404-Route und der Redirect `/mehr`. Die Nebenrouten laden dagegen je als eigener Chunk beim ersten Aufruf: Suche, Vokabularübersicht, Vokabulardetail, About, Datenschutz, Impressum, Lizenzen sowie Übersicht, Verbundseite und Dokumentdetail der Informationsverbünde. Die Grenze ist ein `import()` mit Named-Export-Adapter und Literalpfad (`staticPageRoutes.tsx`, für das Vokabulardetail `vocabularyDetailPage.ts`, für die Arbeitsrouten `appRoutes.tsx`), verpackt in `lazyPage` (`src/app/lazyPage.ts`); dynamisch zusammengesetzte Importpfade erzeugen keine Chunk-Grenze. `lazyPage` liefert `load()` für den Router und `preload()` für das Vorladen; beide teilen sich einen laufenden Ladevorgang, und nach einem Fehlschlag versucht der nächste Aufruf es neu.

`appRoutes.tsx` gibt jeder Lazy-Route das Routenfeld `lazy`: Der Router lädt den Chunk über `lazyPage.load()`, bevor er die Navigation festschreibt. Bis dahin bleiben vorige Seite und Titel stehen, und `useNavigation()` meldet `loading`; danach erscheint die neue Seite ohne Zwischenzustand. Bei einer Navigation per Link oder Programm (PUSH, REPLACE) schreibt der Router auch die Adresszeile erst mit der neuen Seite; bei Zurück und Vorwärts (POP) zeigt die Adresszeile das Ziel schon während des Wartens, weil der Browser sie vor dem Router wechselt. `src/test/browser/navigationPop.browser.test.ts` prüft den POP-Fall in Chromium. Eine weitere Navigation löst eine wartende ab, ein später eintreffender Chunk wechselt die Seite nicht mehr. Beim Direktaufruf zeigt `hydrateFallbackElement` den Ladezustand innerhalb der Shell, solange der Router den Chunk der Einstiegsseite lädt: `RouteLoading` (`src/app/RouteBoundary.tsx`) ist ein Statusbereich (`<output>`, implizite Rolle `status`) mit sichtbarem Text und Spinner und trägt Seitentitel und eine verborgene Hauptüberschrift (`sr-only`). Den Titel gibt die Routentabelle mit, für das Vokabulardetail „Vokabulare“.

Die Ladefläche `RouteLoading` hat unter `md` eine Mindesthöhe von 16 rem und darf ab `md` mit `md:min-h-0` auf den verfügbaren Platz über dem Footer schrumpfen. `src/test/browser/routeLoadingLayout.browser.test.ts` prüft den Direktaufruf einer wartenden Lazy-Route bei 744, 1024 und 1440 × 300 px auf sichtbare, per Pointer erreichbare Footerlinks sowie unter `md` auf die mobile Mindesthöhe.

Die Ladefläche des Katalogs in `CatalogBrowser` (`Katalog wird geladen…`) füllt unterhalb von `md` mit `min-h-[calc(100dvh-3.5rem)]` mindestens den dynamischen Viewport abzüglich der 3,5 rem hohen Kopfzeile. Ab `md` darf sie mit `md:min-h-0` auf den Platz über dem Footer schrumpfen. React entfernt die mit `catalog-loading` gekennzeichnete Ladefläche beim Wechsel zur Katalogansicht. Dieselbe Testdatei prüft sie bei 744, 1024 und 1440 × 300 px auf erreichbare Footerlinks und unter `md` auf die Mindesthöhe.

Eine pfadlose Route mit `ErrorBoundary` umschließt alle Seiten. Sie fängt fehlgeschlagene Chunks und Renderfehler jeder Route, auch der eager Kernrouten, ersetzt nur den Routeninhalt innerhalb von `<main>` und lässt Kopfzeile, Seitenleiste und Footer bedienbar. Die Fehlerfläche `RouteLoadError` (`role="alert"`) bietet „Neu laden“ und einen Link zur Startseite, trägt den Titel der fehlgeschlagenen Route (`pendingTitle` in `appRoutes.tsx`) oder den Produktnamen und zeigt nie den Fehlerinhalt. Es gibt keinen automatischen Neuladeversuch und keinen Handler für `vite:preloadError`; ein Neuladen ist eine bewusste Handlung. Der Router setzt den Fehlerzustand bei der nächsten Navigation zurück. Um die Shell selbst liegt keine Fehlergrenze (siehe `PageTitle`).

Das Build-Plugin `github-pages-spa-fallback` gibt jedem statischen Einstieg einer Lazy-Route ein `<link rel="modulepreload">` auf den Chunk seiner Seite; der Browser fragt ihn damit parallel zum Hauptchunk an. Welche Route auf welches Seitenmodul zeigt, steht in `src/app/lazyRouteModules.mjs`; das Plugin erkennt die gehashten Chunks im Bundle am Fassadenmodul dynamischer Einstiege und trägt die Pfade mit der aufgelösten Deployment-Basis ein. Fehlt für eine zugeordnete Route ein Chunk, bricht der Build ab. `lazyRouteModules.test.ts` prüft die Tabelle paarweise gegen die Routentabelle: Jede Lazy-Route muss genau auf das Modul zeigen, das ihr `lazyPage`-Import in `staticPageRoutes.tsx` lädt. Einstieg `/`, Katalog-, Gruppen- und Kontrolleinstiege und `404.html` bleiben ohne Preload; das Vokabulardetail hat keine statischen Einstiege.

`main.tsx` wartet vor dem Anlegen des Routers höchstens `INITIAL_PAGE_WAIT_MS` (`src/app/initialPage.ts`) auf den Chunk der Einstiegsseite (`preloadInitialPage`). Ist er eingetroffen, erfüllt sich das `lazy` der Einstiegsroute ohne Netzwerk, der Router ist beim ersten Render fertig, und die Seite erscheint ohne Ladezustand. Die Wartezeit ist hart begrenzt. Ein hängender oder fehlgeschlagener Request, ein Pfad ohne Chunk und der Ablauf der Frist lassen die Anwendung in jedem Fall normal rendern, notfalls mit Shell und Ladezustand. Das erste Rendern startet `main.tsx` als Transition (`startTransition`): React rendert es in Zeitscheiben, und das vorgerenderte Markup der Startseite bleibt bis zum Commit sichtbar. Der Basispfad fällt nur ab, wenn danach `/` oder das Ende folgt.

Wartet eine Client-Navigation, meldet das ein Hinweis. `useNavigationPendingNotice()` (`src/app/navigationPending.tsx`) liest `useNavigation()` und erfasst damit jede Navigation, ob per Link, Tastenkürzel, Programm oder Zurück-Taste; er meldet `true`, sobald die Navigation länger als `NAVIGATION_PENDING_DELAY_MS` (300 ms) wartet. `AppShell` legt `NavigationPendingProvider` um die Shell und stellt den Wert über `NavigationPendingContext` (`src/state/NavigationPendingContext.ts`) bereit; der Kontext reicht durch die Portale der Dialoge. Beide Anzeigen sind dauerhaft gemountete Statusbereiche (`<output>`, implizite Rolle `status`, `NavigationPendingStatus` in `src/components/NavigationPendingStatus.tsx`), zeigen „Seite wird geladen…“ mit Spinner als schwebende Pille und fangen keine Zeiger ab, die vorige Seite bleibt bedienbar. `NavigationPendingIndicator` steht direkt in der Shell, außerhalb der Bereiche, die die mobile Schublade `inert` setzt: Bei offener Schublade sind `<main>`, der Footer-Container und die Steuerungen der Kopfzeile außer dem Menüknopf `inert`, bei geschlossener die Schublade selbst. Mit `z-50` liegt er sichtbar über der offenen Schublade unter der Kopfzeile. Bei offenem modalem Dialog ist `#root` samt diesem Hinweis inert; dann meldet `DialogNavigationStatus` innerhalb des `<dialog>` denselben Zustand oben mittig über dem Dialoginhalt. Filter-Sheet und Export-Sheet rendern ihn je einmal; da tiefere Dialogebenen ebenfalls inert sind, ist stets genau ein Statusbereich erreichbar. `src/test/browser/dialogNavigation.browser.test.ts` prüft in Chromium am nicht modalen Tablet-Inline-Panel mit echtem `ControlDetail`, dass genau der Shell-Hinweis erreichbar ist. Der Hinweis verschwindet, sobald der Router wieder `idle` meldet: mit der neuen Seite, mit der Fehlerfläche oder weil eine weitere Navigation die wartende abgelöst hat. Ein hängender Chunk-Request erzeugt keinen Fehler; der Hinweis bleibt dann stehen, bis eine andere Navigation ihn ablöst.

Die Anwendung lädt den Chunk einer Lazy-Route schon bei Navigationsabsicht vor (`src/app/routePrefetch.ts`). Ist der Chunk beim Klick noch nicht vollständig da, wartet die Navigation auf den Rest, und ab 300 ms meldet der Hinweis das Warten. Ein Listener in der Shell reagiert in der Capture-Phase auf `pointerover` (Maus), `focusin` (Tastatur) und `pointerdown` (Touch) auf einen `<a href>` und löst für eine Lazy-Route, auch das Vokabulardetail, höchstens einmal das `preload()` ihrer `lazyPage` aus; ist der Chunk beim Klick da, schreibt der Router die Navigation ohne Netzwerk fest. Der Pfad wird relativ zur Deployment-Basis bestimmt und nur dann beachtet, wenn der Link auf dieselbe Origin zeigt: Externe Links, andere Origins, `target` außer `_self`, `download`, Hash-Links, Kernrouten, Weiterleitungen und unbekannte Pfade lösen nichts aus, und ein Pfad wie `/Basis-x` gehört nicht zu `/Basis`. Mit `navigator.connection.saveData === true` unterbleibt das Vorladen; fehlt die Schnittstelle, ist es aktiv. Beim Start und im Leerlauf lädt nichts vor, Bytes fließen nur bei Absicht.

## Bereiche und Arbeitsroutenraum

Die Anwendung hat zwei Bereiche: **Katalog** (alle Pfade außerhalb von `/informationsverbuende`) und **Arbeitsbereich** (`/informationsverbuende` und alle Pfade darunter). `areaForPath()` in `src/app/routes.ts` ordnet jeden Pfad genau einem Bereich zu.

Die Muster und Builder der Arbeitsrouten stehen in `src/app/routes.ts`.

| Route | Ansicht | Seite |
| --- | --- | --- |
| `/informationsverbuende` | Arbeitsbereich: Abschnitt „Anwendungsbereiche“ (Name, Anzahl zugeordneter Verbünde) und Abschnitt „Alle Informationsverbünde“ (Name des zugeordneten Anwendungsbereichs oder „Unzugeordnet“ und Paketspalte; bei `scopesFailed` steht in beiden „Anwendungsbereiche nicht lesbar“); Anwendungsbereich anlegen (Anlageansicht ohne eigene Route; Abbrechen gibt den Fokus an den auslösenden Einstieg im Kopf oder im Leerzustand zurück), Verbünde anlegen, umbenennen, mit Bestätigung löschen, Gesamt- und Verbundsicherung exportieren (eine Datei mit Anwendungsbereich über den Dialog „‹Verbund› sichern“), Sicherung wiederherstellen (Prüfblatt ohne eigene Route); Betreten der Seite fokussiert die Überschrift „Arbeitsbereich“, außer eine wiedergeöffnete Anlageansicht oder ein laufender Löschdialog führt den Fokus | `VerbundOverviewPage` |
| `/informationsverbuende/anwendungsbereiche/:scopeId` | Anwendungsbereich: Kopf mit Name, Umbenennen, Herkunftslabel und Speicherstand; Karte „Abgrenzung“ mit Zusammenfassung, Status „Fehlt“, „Offen“ (mit fehlenden Feldern) oder „Erfasst“, Quellenstand aus `source`, Zuständigkeit und „Abgrenzung erfassen“ beziehungsweise „Abgrenzung bearbeiten“; bei Schreibsperre ist „Abgrenzung erfassen“ deaktiviert und „Abgrenzung ansehen“ öffnet eine vorhandene Abgrenzung im schreibgeschützten Editor. Der Editor hält Eingabe und Vergleichsstand je `scopeId` in `boundaryDrafts` im Arbeitsspeicher des Tabs über Routenwechsel; „Abbrechen“ verwirft den Entwurf, ein erfolgreiches Speichern nur dann, wenn kein neuerer Entwurf ihn ersetzt hat. Der Entwurf merkt sich zusätzlich `itemId` und Inhalt der gespeicherten Abgrenzung, auf der er beruht (`ScopeBoundaryDraft` in `src/domain/scopeBoundary.ts`); `boundaryDraftBase()` übernimmt einen neueren Vergleichsstand nur, wenn derselbe Eintrag mit demselben Inhalt gespeichert ist, etwa nach einer Zuordnungsänderung. Nach `WORKSPACE_SAVE_CONFLICT` liest der Provider den Bestand neu; liegt dann eine geänderte Abgrenzung vor, ersetzt erst „Aktuellen Stand laden“ die Eingabe durch sie und übernimmt deren Vergleichsstand; scheitert ein Speichern, fokussiert der Editor die Fehlermeldung, ein Tab führt von dort zu „Aktuellen Stand laden“, und das Laden fokussiert die Editorüberschrift. Quellenstand und Zuständigkeit brechen auch ohne Leerzeichen innerhalb der Karte um; Liste der zugeordneten Verbünde mit Links auf ihre Verbundrouten, Paketspalte und Aktionen zum Wechseln und Aufheben der Zuordnung, Auswahl vorhandener unzugeordneter Verbünde und Anlage im Bereich. Bei `scopesFailed` erscheint „Anwendungsbereich nicht lesbar“ | `ScopeOverviewPage` |
| `/informationsverbuende/anwendungsbereiche/:scopeId/grundlagen` | Gemeinsame Grundlagen des Anwendungsbereichs mit der Liste „Alle Voraussetzungen“ und der Bearbeitung von Kontext, Verpflichtungen und interessierten Parteien | `ScopeFoundationsPage` |
| `/informationsverbuende/:verbundId` | Verbund-Übersicht mit fünf Stationskarten und einklappbaren Listen für Dokumente und Diagnosen. Der Kopf zeigt den Anwendungsbereich oder „keiner“ und das Anforderungspaket und bietet Zuordnen, Paket festlegen, Umbenennen und Löschen. | `VerbundPage` |
| `/informationsverbuende/:verbundId/station/:station` | Dokumentliste gefiltert auf den Root-Typ einer Station; an der Station `poam` zusätzlich der Umsetzungsfortschritt | `VerbundPage` |
| `/informationsverbuende/:verbundId/dokument/:localId` | Referenzkanten eines Dokuments mit Feld, Pflicht und Zustand; für Root `profile` und `system-security-plan` die Bearbeitungsansicht, für SSPs zusätzlich die lesende Inhaltsansicht | `DocumentReferenceDetailPage` |

`verbundId`, `scopeId` und `localId` sind die vom Speicher vergebenen UUIDs (`docs/PERSISTENCE.md` §5); `station` stammt aus der geschlossenen Menge `profile`, `ssp`, `assessment`, `poam` (`WORKSPACE_STATIONS` in `src/domain/workspaceStations.ts`). Die Builder werfen bei jedem anderen Wert, ohne ihn in die Fehlermeldung zu übernehmen. Eine Route mit unbekannter oder ungültiger Identität, einer unbekannten Station oder einem Dokument eines anderen Verbunds zeigt einen eigenen Nicht-gefunden-Zustand (`WorkspaceStatePage`). Die Seiten setzen feste Titel aus `PAGE_TITLES`; Name des Anwendungsbereichs, Verbundname, Dokumenttitel und andere Dokumentwerte erscheinen nur im Seiteninhalt, nie in Route, Verlaufszustand oder `document.title`. Eingaben im Bereich schreiben nichts in die URL; die Kopfzeilensuche bleibt die Katalogsuche auf `/suche`.

Den Bereichswechsel trägt `AreaSwitch` (`src/components/AreaSwitch.tsx`): auf dem Desktop links im App-Kopf neben der Marke, außerhalb des Desktops in der ersten Zeile der Navigationsschublade. Beide Ziele sind Links in einer `nav` „Bereiche“; der aktive Bereich trägt `aria-current="true"`. „Katalog“ führt auf `buildCatalogUrl()` des aktiven Katalogs, „Arbeitsbereich“ auf `/informationsverbuende`. `useShellArea()` (`src/app/useShellArea.ts`) hält mit `useBlocker()` jede Router-Navigation vom Arbeitsbereich in den Katalogbereich an und ruft vorher `flushAutosaves()` auf: Bereichswechsel, Catalog-Karte der Verbund-Übersicht, Kopfzeilensuche, Lupe, Suchkürzel, Markenlink sowie Zurück und Vor im Browserverlauf. Dasselbe gilt für jede Navigation weg von einer Dokumentroute (`WORKSPACE_DOCUMENT_ROUTE_PATTERN`), auch innerhalb des Bereichs. Scheitert ein registriertes Autosave, bleibt die Arbeitsroute stehen und die Speichermeldung erscheint. Jeder angehaltene Navigationsversuch ruft `flushAutosaves()` selbst auf, nach dem Ende des vorigen Aufrufs; nur der jüngste Versuch führt die Navigation aus oder setzt den Blocker zurück. Ein Versuch, den ein neues Ziel oder eine Navigation innerhalb des Bereichs ersetzt hat, bleibt nach dem Speichern ohne Wirkung auf den Router. Das Schließen oder Neuladen des Tabs läuft nicht über den Router und speichert nicht.

Die Shell teilt Kopf, Suche, Schublade und Footer zwischen beiden Bereichen. `ShellSidebar` (`src/app/ShellSidebar.tsx`) zeigt im Katalogbereich den Katalog-Explorer; im Arbeitsbereich ist das `<aside>` auf dem Desktop ausgeblendet, und die Schublade trägt außerhalb des Desktops nur den Bereichswechsel. Auf jeder Route eines Verbunds (Übersicht, Station, Dokument) rendert die `AppShell` über der Hauptspalte die `StationStrip` (`src/features/workspace/StationStrip.tsx`), eine `nav` „Stationen“ mit den Reitern Übersicht, Profile, SSP, Assessment und POA&M: auf dem Desktop unterstrichen, außerhalb des Desktops als waagerecht scrollende Pillen unter einer Zurückzeile zum Anwendungsbereich oder bei unzugeordnetem Verbund zum Arbeitsbereich. Der aktive Reiter trägt `aria-current="page"`. Ein Punkt je Station fasst die Statuswörter ihrer Dokumente zusammen: Amber bei mindestens einem Entwurf, Grün, wenn alle Dokumente gültig sind, kein Punkt bei einer leeren Station; der zugängliche Name nennt denselben Zustand als Text. Keine Station ist gesperrt. Rechts im App-Kopf zeigt `VerbundPath` (`src/app/VerbundPath.tsx`) auf dem Desktop im geöffneten Verbund die Verbundwahl (`ScopeSwitcher` mit `tone="header"`). Ab `xl` ergänzt der Pfad die Links zum Arbeitsbereich und zum zugeordneten Anwendungsbereich. Die Suchspalte hat auf dem Desktop eine Mindestbreite von 14 rem, bei langen Namen kann der Pfad schmaler werden. Die `menuitemradio`-Einträge führen auf die Verbundübersichten im selben Anwendungsbereich beziehungsweise in der Gruppe der unzugeordneten Verbünde. Bereichs- und Verbundnamen im Pfad sind auf 16 rem und zwei Zeilen begrenzt. Auf der Route eines Anwendungsbereichs trägt dessen Name `aria-current="page"`. Der Katalogbereich hat keinen Verbundpfad. Im Arbeitsbereich blendet der Footer die Integritätsanzeige des Katalogs aus (`showVerification`).

`ScopeMembershipViews.tsx` rendert die Mehrfachauswahl, die Einzeländerung und die Anlage im Anwendungsbereich auf der aktuellen Route. Die Ansichten fokussieren beim Öffnen ihre Überschrift. Beim Abbrechen erhält die auslösende Aktion den Fokus. Die Mehrfachauswahl bietet unzugeordnete Verbünde an und listet den zugeordneten Bestand separat. Die Einzeländerung zeigt aktuellen und gewünschten Anwendungsbereich sowie unter „Bleibt erhalten“ die Anzahl der erhaltenen Dokumente und den Paketzustand. Ein `ConfirmDialog` mit Fokus auf „Abbrechen“ sichert die Bestätigung für Zuordnen, Wechseln und Aufheben. `assignVerbuende` und `changeVerbundScope` vergleichen die angezeigten Speicherstände in der Schreibtransaktion. Bei einem Konflikt liest der Provider den Bestand neu und die Ansicht hält die Auswahl sichtbar. `createVerbund(name, scope)` legt Verbund und Zuordnung in derselben Transaktion an. Der Name für eine begonnene Verbundanlage bleibt bei Routenwechseln im Arbeitsspeicher des Tabs. „Abbrechen“ verwirft die Eingabe. Bei Schreibsperre sind die Einstiege und das Absenden gesperrt.

Die Übersicht eines Anwendungsbereichs zeigt die Karte „Gemeinsame Grundlagen“. Die Karte zeigt pro Kategorie die vorhandenen Quellenstände der aktiven Einträge zusammen mit den zugehörigen Zuständigkeitsrollen. Einträge mit gleichem Quellenstand teilen sich eine Angabe mit ihren unterschiedlichen Rollen. Der Kartenlink „Grundlagen öffnen“ und der gleichnamige Link in zugeordneten Informationsverbünden führen zur gemeinsamen Liste „Alle Voraussetzungen“. Sie bewertet acht Kategorien anhand der aktiven Einträge des Anwendungsbereichs. „Fehlt“ steht für eine Kategorie ohne Eintrag, „Offen“ benennt fehlende Angaben und „Erfasst“ setzt vollständige Pflichtangaben in allen aktiven Einträgen voraus. Für Kontext braucht es zusätzlich mindestens einen vollständig erfassten inneren und äußeren Faktor.

In der Liste lassen sich Kontextfaktoren, Verpflichtungen und interessierte Parteien hinzufügen und bearbeiten. Quelle und Stand stammen aus den Quellenfeldern. Quelltexte erscheinen als Text. Ein unvollständiger Eintrag kann gespeichert werden. Bei einem Konflikt oder Speicherfehler bleibt die Eingabe im Editor sichtbar. Nach einem Konflikt kann die ISB den aktuellen Speicherstand ansehen und als Vergleichsstand übernehmen. Das nächste Speichern prüft diesen Stand erneut. Bei einem Ansichtswechsel bleiben Grundlageneingaben mit ihrem Vergleichsstand im Arbeitsspeicher des Tabs. Das Prüfblatt für die Gesamtwiederherstellung und „Vorher sichern“ bei Gesamtlöschung bieten das Speichern oder Verwerfen dieser Entwürfe an. Nach einer bestätigten Umbenennung oder Speicherung der Abgrenzung übernimmt der Provider den Scope-Stempel für Grundlagenentwürfe auf derselben Basis. Beim Speichern einer Grundlage führt er den Stempel nur für Entwürfe außerhalb der gespeicherten oder ersetzten Einträge fort. Während die Wiederherstellung eine offene Eingabe speichert, sind die Klärungszeilen gesperrt. „Abbrechen“ im Editor verwirft den Entwurf. Bei Schreibsperre bleibt die Liste lesbar. Das Gesamtbackup transportiert die Einträge gemeinsam mit ihrem Anwendungsbereich.

Der Workspace-Provider wartet vor der Wiederherstellungsvorschau und der Klärung offener Eingaben auf laufende Grundlagenspeicherungen. Ein bestätigter Schreibvorgang entfernt den zugehörigen Entwurf, solange er dieselbe Eingabe enthält. Tritt danach ein Fehler bei Vorschau, Sicherung oder Wiederherstellung auf, bleibt die bestätigte Eingabe im Bestand.

Katalog- und Arbeitsbereich teilen keine Seitenkomponenten: Code unter `src/features/workspace/` liest Klasse-2-Daten ausschließlich über `useWorkspace()`, Katalogseiten ausschließlich über `useCatalog()`. Jedes lokale Dokument trägt das Label „Eigene Daten · kein Integritätsnachweis“ und das Statuswort „Entwurf“ (`documentState` `draft`) oder „Gültig“ (`imported`, `export-ready`; beide setzen beim Speichern ein schemagültiges Dokument voraus). Die Dokumentliste ordnet nach Root-Typ entlang der Stationen, dann nach Titel; `assessment-plan` und `assessment-results` stehen als zwei Dokumente, `component-definition` und lokale `catalog` nur in der ungefilterten Liste. Die Dokumentdetailansicht zeigt jede Kante aus `buildWorkspaceGraph()` mit JSON Pointer, Pflicht (`DOCUMENT_REFERENCE_REQUIREMENT` für die acht Dokumentverweise, sonst „keine Angabe“) und Zustand; ein externer `href` steht als Text mit „extern, nicht aufgelöst“ und ist kein Link.

### POA&M-Station

Die Verbund-Übersicht (`VerbundPage` ohne Station) zeigt den Kopf mit Name, „Umbenennen“ (eine offene Eingabe hält der Provider als `renameDrafts` je Verbund im Arbeitsspeicher des Tabs über Routenwechsel; Speichern verwirft sie, wenn sie dem gespeicherten Namen entspricht, sonst bleibt das Formular mit der weitergetippten Eingabe offen; ein nach Routenwechsel neu aufgebautes Formular bleibt mit gesperrtem Speichern, Abbrechen und Escape, bis die laufende Umbenennung aus `pendingVerbundWrite()` ihr Ergebnis hat; Abbrechen verwirft sie, ebenso jedes Löschen des Verbunds, ein Umbenennen in der Übersicht aller Verbünde und jeder neu gelesene Bestand ohne ihn), „Löschen…“ (Bestätigung über `ConfirmDialog`, danach die Übersicht der Verbünde), Herkunftslabel und Speicherstand „Automatisch gespeichert · vor …“ aus dem jüngsten `savedAt` von Verbund und Dokumenten in einer `aria-live="polite"`-Region. Darunter stehen fünf Stationskarten (`src/features/workspace/StationCards.tsx`) in der Reihenfolge Catalog, Profile, SSP, Assessment, POA&M, je mit OSCAL-Root-Key, Titel, Erklärzeile aus ADR-11, Statuswort, Kennzahl, Änderungszeit und einem Aktionslink, dessen zugänglicher Name Aktion, Titel, Statuswort und Kennzahl nennt. Die Kennzahlen leitet `deriveStationMetrics()` (`src/domain/verbundStationMetrics.ts`) in `deriveVerbundView()` ab: Catalog die Controls des einen gebundenen, ausgelieferten BSI-Katalogs, dessen Katalogbereich die Karte dann verlinkt (`catalogKey`; ohne gezählten Katalog führt sie auf den zuletzt aktiven Katalog), Profile die Controls der Profilauflösung von den Controls der Importziele, SSP die `implemented-requirements`, deren `control-id` als `ssp-control`-Kante in der Baseline auflöst, von den Controls der Baseline, Assessment Results die Gesamtzahl der Findings sowie die Findings mit `target.status.state` `not-satisfied` und bei einer Anzahl größer null die Findings ohne einen der Statuswerte `satisfied` oder `not-satisfied`, sofern `results` mindestens ein Objekt enthält und jedes vorhandene `findings` ein Array aus Objekten ist, POA&M die `poam-items` ohne erklärte Umsetzung, sofern `poam-items` mindestens ein Objekt enthält und nur Objekte, aus `derivePoamProgress()` und davon die mit Fristlage „überschritten“ und die mit „Fristlage unbekannt“; die Karte zeigt sie als „n Maßnahmen · Umsetzung nicht erklärt“, „n überschritten“ und „n Fristlage unbekannt“. Findings mit demselben Ziel werden einzeln gezählt; die Zahl bezeichnet keine eindeutigen geprüften Anforderungen. Das Statuswort „Gültig · Schema“ bezeichnet den technischen Dokumentzustand und belegt weder Vollständigkeit, Umsetzung, Wirksamkeit noch eine methodische Freigabe. Die Fristen gelten gegen die Systemzeit der Ableitung (`metricsComputedAt`); die POA&M-Karte nennt diesen Zeitpunkt bei jeder POA&M-Kennzahl, auch ohne überschrittene oder unbekannte Fristlage. Fehlt die Grundlage, fehlt die Kennzahl; mehrere Dokumente desselben Root-Typs zeigen die Dokumentanzahl. Eine Station ohne Dokument zeigt „Noch kein Dokument“. Prüfplan und Prüfergebnisse stehen in der Assessment-Karte mit je eigenem Statuswort. Solange kein Assessment Results vorliegt oder eines davon Entwurf ist, trägt die POA&M-Karte den Hinweis, dass keine Reihenfolge erzwungen wird. Unter den Karten stehen „Alle Dokumente“ und „Diagnosen“ als eingeklappte `details`; dort sind auch `component-definition` und lokale `catalog` erreichbar.

Unter „Anwendungsbereich:“ steht im Verbundkopf die Zeile „Anforderungspaket:“ (`src/features/workspace/RequirementPackageState.tsx`). Den Zustand liest der Provider mit `listRequirementPackages()` beim Öffnen, Neuladen und nach jedem Schreiben in `packages`. Ohne Paket zeigt sie den Chip „Paket fehlt“ und „Festlegen…“; ein festgelegtes Paket mit Titel, Root-Typ, Version, „Stand ‹last-modified›“ und Quellenstand („Quelle ‹artifactKey› · Commit ‹8 Zeichen›“ oder „Quellenstand offen“) und „Ändern…“; ein überholtes mit Chip „Überholt“, Titel, festgelegtem und aktuellem Stand und „Neu festlegen…“; ein nicht auflösbares mit Chip „Nicht auflösbar“, Root-Typ, Version, festgelegtem Stand, „Dokument nicht mehr vorhanden“ und „Neu festlegen…“. Paketspalte und „Bleibt erhalten“ zeigen Titel, „Paket fehlt“, Titel mit „Überholt“ oder „Nicht auflösbar“. Die Aktion öffnet `PackagePickPage` ohne eigene Route und fokussiert deren Überschrift „Anforderungspaket festlegen“. Die Ansicht listet alle gespeicherten `profile` und `catalog` des Verbunds mit Titel, Statuswort, Root-Typ, Version, Stand und Quellenstand, wählt höchstens das bisherige Paket vor und bietet „Kein Paket“, wenn eines festgelegt ist, auch ohne verbleibende Kandidaten. Ein Kandidat mit Lücken nach `missingStandFields()` ist nicht wählbar und zeigt „Fehlt: ‹Angaben›“ mit dem Korrekturweg: ein `profile` „in der OSCAL-Datei ergänzen, dann Profil-Datei einlesen →“ mit Link auf die Station `profile`, ein `catalog` „in der Sicherungsdatei ergänzen, dann Sicherung wiederherstellen →“ mit Link auf die Arbeitsbereichsübersicht. Während des Speicherns sind Auswahl und „Abbrechen“ gesperrt. Die Bestätigung heißt „„‹Titel›“ festlegen“ beziehungsweise „Festlegung aufheben“. Ohne Profile und Catalog verweist sie mit „Anforderungspaket anlegen →“ auf die Station `profile`. Bei `WORKSPACE_SAVE_CONFLICT` bleibt sie offen und meldet „Paket oder Dokument inzwischen geändert. Nichts festgelegt. Aktuellen Stand laden und erneut prüfen.“. Nach dem Festlegen fokussiert die Verbund-Übersicht ihre Überschrift, nach „Abbrechen“ die auslösende Aktion. Profile-Titel stehen nur im Seiteninhalt.

Stationsrouten zeigen Stationsaktionen, die auf den Root-Typ der Station gefilterte Dokumentliste und die Diagnosen des Verbunds. `VerbundPage` zeigt an der Station `poam` unter der Dokumentliste `PoamProgressList` (`src/features/workspace/poam/PoamProgressList.tsx`). Die Liste lädt jede gespeicherte POA&M-Quelle des Verbunds über `useWorkspace().documents.getDocument()`, leitet sie mit `parsePoamDocument()` ab und bildet mit `derivePoamProgress()` aus `src/domain/poamProgress.ts` je `poam-item` eine Zeile. Entwürfe aus dem Autosave fließen nicht ein. Die Abschnitte „Umsetzung nicht erklärt“ und „Umsetzung erklärt“ trennen die Zeilen nach `completed` und sind gezählt. Eine Zeile mit erklärter Umsetzung zeigt „Umsetzung erklärt“, „Wirksamkeit nicht belegt“ und den unveränderten `risk.status`; bei Fristlage „überschritten“ steht dort „Einhaltung nicht belegt“. Fristlücken stehen mit Grund unter der Zeile, eine aufklappbare `details`-Zeile „Quellen“ nennt je Aussage Quellpfad (JSON Pointer) und Quellwert. Die Sortierung nach Frist, Verantwortlichen oder Stand liegt im Komponentenzustand und erreicht die URL nicht. Die Liste schreibt nicht in den Speicher; jede Zeile verlinkt die Dokumentroute des POA&M. Die Frist erscheint als unveränderter Quellwert mit Zeitzonenangabe, die Fristlage mit dem Zeitpunkt ihrer Berechnung.

### Assessment-Results-Lesepfad

`VerbundPage` bietet an der Station `assessment` „Prüfergebnisse-Datei einlesen“ über `WorkspaceFileImport` mit Root `assessment-results`. Die Dateigröße wird vor `arrayBuffer()` geprüft; `importClass2OscalDocument()` prüft Bytes, Root, Version und Schema. `addDocument()` speichert die unveränderte Quelle als `imported`; die Dokumentroute enthält ausschließlich Verbund-ID und lokale Dokument-ID. Importablehnungen zeigen Stufe und Code ohne Dateiname, Inhalt oder rohe Fehlertexte.

`DocumentReferenceDetailPage` öffnet für `assessment-results` die `AssessmentResultsPage`. `loadAssessmentResults()` lädt genau das ausgewählte Dokument und leitet es mit `parseAssessmentResultsDocument()` ab. Ein Prüfplan kommt ausschließlich aus einer einzelnen aufgelösten lokalen `ar-import-ap`-Kante desselben Verbunds; ein SSP ausschließlich aus dessen `ap-import-ssp`-Kante. Die Kanten müssen zum aktuellen `href` passen; fehlende oder unpassende Ziele bleiben unaufgelöst. Die Ansicht ruft keine Referenzziele über das Netz ab.

Ergebniswahl, Abschnittswahl und Auswahl einer Zeile liegen im Komponentenzustand. `AssessmentResultList` zeigt Findings, Observations oder Risks mit Zählungen und zunächst 50 Zeilen; weitere Zeilen erscheinen in Schritten von 50. Die Risikoliste zeigt höchstens drei Maßnahmen-Lifecycles pro Zeile und die Anzahl weiterer Maßnahmen. Detail-Listen zeigen zunächst 50 Einträge und lassen weitere in Schritten von 50 anzeigen. `assessmentRelations.ts` indiziert Beobachtungen und Risiken einmal je geladenem Dokument; Rückverweise und Zählungen berücksichtigen ausschließlich aufgelöste Modellreferenzen aus allen Ergebnissen. Wiederholte Verweise desselben Objekts erhöhen die Verwendungszahl nicht. Ab `46.5rem` bindet `md:h-full` die Ansicht an die verfügbare Höhe, und das gewählte Detail steht neben der unabhängig scrollenden Liste. Die Liste behält mindestens `12rem` Höhe; bei langen Dokumentköpfen oder geöffneten Zusatzbereichen scrollt auch die linke Spalte. Darunter ersetzt das Detail die Liste, und „Zur Liste“ setzt den Tastaturfokus auf die gewählte Zeile zurück. Modelldiagnosen zeigen Stufe, Code und strukturellen Pfad in Schritten von 50.

`AssessmentDetail` zeigt Quellstatus, Observation-Gültigkeit aus dem Evidenz-Read-Model, Remediations, Referenzzustände und Urheberangaben als Text. Namen und SSP-Aussagen stammen aus den vom Adapter aufgelösten Pfaden der explizit gebundenen Quellen. `EvidenceResourcePreview` erhält nur eindeutig aufgelöste Ressourcen des eigenen Back Matter; Vorschau, Download und Hashprüfung beginnen auf Nutzeraktion. Die Ansicht interpretiert kein Quell-Markup, aktiviert keine Quell-UUID als Route und dekodiert keine Evidenz beim Öffnen.

### SSP-Station

`VerbundPage` bietet an der Station `ssp` „Neues SSP“ (`NewSspForm`) und „SSP-Datei einlesen“ (`src/features/workspace/WorkspaceFileImport.tsx`). Die Dateigröße wird vor `arrayBuffer()` geprüft; `importClass2OscalDocument()` prüft Bytes, Root, Version und Schema im Klasse-2-Worker. Nur `system-security-plan` wird über `useWorkspace().documents.addDocument()` als `imported` aufgenommen; die Quelle bleibt unverändert. Nach einem Verbundwechsel oder Verlassen der Station darf ein ausstehender Import weder eine neue Aufnahme beginnen noch die aktuelle Route steuern. Eine bereits laufende Speichertransaktion bleibt atomar.

`SspEditorPage` zeigt unter den Formularen `SspDocumentContent`: Die Ansicht lädt das ausgewählte Dokument, hält die mit `parseSspDocument()` abgeleitete Projektion und entlässt den Quellgraphen. Metadaten, Baseline, Systemmerkmale, Systemimplementierung und Anforderungsumsetzung sind aufklappbar. `SspFields` rendert ausschließlich erlaubte Projektionsfelder als Text; Referenzobjekte und interne Pfade gehören nicht zum Feldbaum. Listen zeigen zunächst 50 Einträge und lassen weitere in Schritten von 50 anzeigen. Geschlossene Gruppen halten ihren Feldinhalt nicht im DOM. UUIDs und `href` bleiben inaktiv; Markup wird nicht als HTML interpretiert, Back-Matter-base64 wird nicht aktiviert.

Die SSP-Detailprojektion erhält keinen Baseline-Katalog und kennzeichnet ihre Anforderungsbezüge als „nicht auflösbar im aktuellen Kontext“. Die vorhandene Referenzansicht zeigt die separat berechneten Graphkanten und Bindungszustände. Modelldiagnosen erscheinen mit Stufe, Code und strukturellem Pfad in Schritten von 50 Einträgen. Importablehnungen zeigen Stufe und Code ohne Dateiname oder Inhalt; Speicherfehler erscheinen über die Workspace-Meldung. Die gemeinsame Dateiaufnahme `WorkspaceFileImport` öffnet für Profile, SSPs und Assessment Results die Dokumentroute, sobald die aktualisierte Verbundansicht das gespeicherte Dokument enthält. Sie sperrt doppelte Dateiereignisse während einer Aufnahme und bricht beim Verlassen der Station oder beim Verbundwechsel ihr Speichersignal ab. Schlägt das Nachladen fehl, zeigt `WorkspaceStatePage` die Speichermeldung mit „Neu laden“. Herkunftslabel und feste Dokumentseitentitel stammen aus der gemeinsamen Dokumentansicht.

Die Bearbeitung (`src/features/workspace/ssp/`) nutzt dieselben Routen und denselben Speicherzugang wie die Profile-Station; einen eigenen Store oder eine eigene Route hat sie nicht.

- **Neuanlage:** `NewSspForm` verlangt Titel und Baseline (ausgelieferter BSI-Katalog oder `catalog`/`profile` desselben Verbunds, `useImportTargets()`; die Version der Baseline begrenzt die Auswahl nicht). Erst „SSP anlegen“ speichert: `createSspSource()` erzeugt Root-UUID, `metadata` mit `oscal-version` 1.2.2, `import-profile.href` als Fragment auf eine neue `back-matter.resource` und leere Rahmenstrukturen; `addDocument()` schreibt das Dokument als `draft` zusammen mit der Bindung am Pointer `/system-security-plan/import-profile/href`.
- **Bearbeitungsansicht:** `DocumentReferenceDetailPage` rendert für Root `system-security-plan` `SspEditorPage` mit `EditorToolbar`, den Formularen für Metadaten (Titel, Version, `published`, Rollen, Parteien), Baseline, Systemmerkmale, Systemimplementierung (Komponenten, Inventareinträge, Benutzer) und Anforderungsumsetzung, darunter lesende Ansicht, Referenzkanten und „Prüfung und Freigabe“. Auf dem Desktop steht rechts das Panel „Speichern und Export“ mit der offenen Pflichtstruktur, außerhalb des Desktops steht die Pflichtstruktur über den Formularen und eine feste Leiste mit „Export“ und „Speichern“ am unteren Rand.
- **Arbeitsstand:** `useSspEditor()` baut auf `useDocumentEditor()` auf, das auch `useProfileEditor()` nutzt: Patches aus `src/domain/sspAuthoring.ts`, Autosave 800 ms nach der letzten Änderung über `autosaveDraft()` und `registerAutosave()`. Ein abgewiesener Patch (Entfernen einer Komponente, auf die eine `component-uuid` zeigt) ändert nichts und erscheint als Meldung. Listenzeilen tragen ihre UUID oder eine lokale Kennung als Schlüssel; eine Liste zeigt zunächst 50 Zeilen und weitere in Schritten von 50. Eine ungespeicherte Baseline-Wahl gilt wie eine Quelländerung als offen: Das Statuswort ist „Entwurf“, der Export gesperrt und die Übernahme eines neueren Stands blockiert. `missingSspStructure()` (`src/domain/sspRequirements.ts`) führt die offene Pflichtstruktur als JSON Pointer; `users` ist in 1.1.x Pflicht, `protocol.name` nur in 1.1.2.
- **Baseline und Anforderungen:** Die Baseline ist eine Bindung, nie ein aufgelöster Verweis. Eine geänderte Wahl liegt bis zum Speichern im Arbeitsspeicher des Tabs (`importTargets`) und trägt den `savedAt` des Stands, gegen den sie getroffen wurde (`basis`); sie wirkt nur gegen genau diesen Stand, nach einem Speichern aus einem anderen Tab gilt beim Wiederöffnen dessen Bindung. `useBaselineControls()` liefert die Control-IDs eines BSI-Katalogs mit bestandener Hashprüfung, solange das SSP nicht an einen anderen Stand gebunden ist, eines lokalen Catalogs über `buildWorkspaceCatalog()` (mehrdeutige IDs machen ihn unauflösbar) oder eines lokalen Profils nach Auflösung im Worker; ein Baseline-Wechsel verwirft eine offene Anforderungswahl; ohne auflösbare Baseline ist die `control-id` als Text einzugeben und als „nicht auflösbar im aktuellen Kontext“ gekennzeichnet.
- **Speichern und Export:** „Speichern“ weist eine `component-uuid` ohne Komponente ab, schreibt sonst die Quelle aus `commitSspSave()` mit dem vollständigen ausgehenden Bindungssatz über `saveDocument()`. `export-ready` („Gültig“) setzt bestandene Zielobjekt-Projektregeln, die bestandene Schemaprüfung und eine Referenzprüfung ohne unauflösbare `component-uuid`, `role-id` oder Party-UUID voraus, sonst bleibt das Dokument `draft`. „Export“ lädt `ssp.json`, das `exportSspDocument()` im Worker aus dem gespeicherten Stand erzeugt (Anfrageart `ssp-export`). „SSP löschen…“ löscht nach Bestätigung Dokument, Entwurf und Bindungen.
- **Katalogstand:** Neuanlage und Speichern ergänzen für eine Baseline auf einem BSI-Katalog das Paar des ausgelieferten, verifizierten Stands (`withCatalogPins`, `catalogPinsForSave`). Ist der Stand gesperrt (`editLocked`), sind Formulare und „Speichern“ deaktiviert und `CatalogPinNotice` bietet „An ausgelieferten Stand binden“ an; `reviewLocked` sperrt die Prüfaktionen.

#### Zielobjektbestand und Schutzbedarf

`SspTargetFields` ergänzt Komponenten, Inventareinträge und Informationsarten um den Schutzbedarf `normal` oder `hoch` samt Begründung. „Bewertung übernehmen“ schreibt das Property in den Arbeitsstand; „Bewertung entfernen…“ verlangt eine Bestätigung. Noch nicht übernommene Bewertungseingaben sperren Speichern, Export, das Verlassen des Bereichs und die automatische Übernahme eines neueren Stands; „Eingaben zurücksetzen“ verwirft sie ausdrücklich. `InventoryReferences` verwendet ausdrücklich gewählte lokale `implemented-components[].component-uuid`; `TargetResponsibility` bearbeitet native Rollen-/Parteizuweisungen. Der Vergleich lokaler UUIDs ignoriert Groß-/Kleinschreibung und erhält gespeicherte Schreibweisen. Importierte Component-Typwerte bleiben freier Text. Die Vorschlagsliste enthält `software`, `hardware`, `virtual-system`, `network`, `service`, `room` und `site`.

`sspCategoryContext()` prüft den geladenen GSPP-Katalog, die Vokabular-Hashprüfung, beide Snapshot-Commits und die Namespace-Provenienz einschließlich Git-Blob-SHA und SHA-256. Der Kategorieneditor verlangt zusätzlich das passende GSPP-Pinpaar im SSP. „Kategorienstand binden…“ ergänzt ein fehlendes Paar nach Bestätigung; ein anderes Paar wird abgewiesen. `closeTargetCategories()` prüft alle Kategorie-UUIDs und Elternkanten auf Eindeutigkeit, fehlende Eltern und Zyklen. Direkte Auswahl und alle Vorfahren bilden UUID-sortierte Mengen; die Ansicht nennt direkte Auswahl und zusätzliche Ableitungsherkunft.

`validateSspTargets()` prüft beim Öffnen des Editors und vor dem validierten Worker-Export Schutzbedarf, Träger, Projektnamen, Coverage und effektive Kategorien. Widerspruch oder fehlender Kategorienkontext sperren semantisches Schreiben und validierten Export. Der ausdrücklich ungeprüfte Erhaltungs-Export serialisiert unverändert die gespeicherte Quelle. Lesen und No-op ergänzen keine Properties. Ein inhaltlich geänderter expliziter Speichervorgang schreibt über `prepareSspTargets()` direkte und effektive Kategorien sowie `protection-need-coverage` gemeinsam mit der Quelle; der Export berechnet keine Werte nach.

Die Ansicht trennt technische Gültigkeit von „Objektbewertung (bisher): X von Y Objekten bewertet“. Vollständige Abdeckung bedeutet mindestens ein vorhandenes Objekt und eine gültige Bewertung an jedem erfassten Component-, Inventory-Item- und Information-Type-Träger. Fehlende Bewertungen erlauben einen technisch gültigen Arbeitsstandexport mit `incomplete`; ungültige Einzelwerte verhindern validierten Export. Die Abdeckung trifft keine Aussage über einen vollständigen Assetbestand, Angemessenheit, Compliance oder Freigabe.

`targetDeletionUses()` zeigt lokale UUID-Verwendungen und explizite direkte/transitive Workspace-Bindungen vor dem bestätigten Entfernen. Als lokale UUID-Verwendung zählen die Schlüssel `component-uuid`, `inventory-item-uuid`, `information-type-uuid` und `subject-uuid`, lokale `href`-Fragmente sowie der `value` der Projektproperties `process-application-uuid` und `process-cia-process-uuid` im Namespace `PROJECT_PROPS_NAMESPACE`, unabhängig von ihrem Träger. Eine fehlende oder veraltete relevante Bindungsquelle sperrt die Löschung. `WorkspaceStore.storeDocument()` erkennt strukturelle Zielobjektlöschung mit UUID-Zählern und prüft sie innerhalb seiner Schreibtransaktion erneut gegen die aktuelle SSP-Quelle und indexiert gelesene eingehende Bindungen; eine neue Bindung verwirft den Save. Ein Save ohne Zielobjektlöschung lädt dafür keine Nachbardokumente oder Bindungslisten. Es gibt keine Kaskadenlöschung. Vorhandene Prüfstände bleiben erhalten. Komponenten können über den nativen Status `disposition` ausgesondert werden. Informationsarten ohne UUID behalten ihre Quelle und eine nur editorinterne Zeilenkennung. Die Bestätigung begrenzt die Verwendungsprüfung auf den lokalen Verbund.

#### Prozesskontext, CIA und Risikoanlass

Der SSP-Editor führt Components mit `type: business-process` im Abschnitt „Geschäftsprozesse“ zwischen Systemmerkmalen und Systemimplementierung. „Prozess übernehmen“ schreibt fachliche ID, Titel, Kurzbeschreibung, Zweck, den nativen Komponentenstatus, lokale Parteien und Anwendungen oder den begründeten Nullfall sowie die drei einzelnen Schutzziele in den Arbeitsstand. Die Prozessverantwortung verwendet die native Rolle `process-owner` und eine oder mehrere lokale Parteien. Eigene Kategorien liegen in den SSP-Metadaten. Jedes Schutzziel kann eine Kategorie zuordnen. Bei gleichzeitiger Bearbeitung derselben Kategorie werden unabhängige Feldänderungen zusammengeführt. Kollidierende Eingaben bleiben im Formular und erscheinen als Konflikt. Unter „Technische Angaben“ bleiben vorhandene Protokollnamen und weitere native Rollenzuweisungen bearbeitbar.

„Geschäftsprozess hinzufügen“ legt neue Prozesse an. Das Typfeld technischer Komponenten weist den reservierten Typ `business-process` mit einem Hinweis auf diese Aktion zurück. Die Zurückweisung schreibt keine Änderung in den Arbeitsstand.

Die Prozessansicht zeigt Kontext, Anzahl bewerteter Schutzziele und Risikoanlass. „Prozess-Schutzbedarf“ zählt Prozesse mit vollständigem Kontext und drei wirksamen Werten. Bei leerer Liste bleibt der Prozess-Schutzbedarf offen. Ein hoher wirksamer Wert zeigt „Explizite Risikobetrachtung erforderlich“. „Objektbewertung (bisher)“ zählt separat die Gesamtbewertungen aller Zielobjekte einschließlich Prozesse.

„Offene Struktur“ listet die fehlenden OSCAL-Pflichtfelder und die offenen Prozesspunkte des Arbeitsstands. Bei leeren Prozesslisten zeigt die Liste einen Erfassungshinweis. Pro Prozess nennt sie offene Kontextangaben und die Anzahl der Schutzziele ohne wirksamen Wert.

Offene Formulareingaben sperren Komponenten-Typwechsel, Speichern, validierten Export und Bereichswechsel bis zum Übernehmen oder Zurücksetzen. Die Übernahme prüft den bearbeiteten Prozess und vergleicht die Sperrbefunde der anderen Prozesse im Arbeitsstand vor und nach dem Patch. Neue Sperrbefunde in anderen Prozessen blockieren die Übernahme und nennen die betroffenen Prozesse. Fehlerhafte Prozessbezüge und verwendete Kategorien mit fehlender oder widersprüchlicher GS++-Zuordnung sperren das explizite Speichern und den validierten Export. Beim bestätigten Binden an den ausgelieferten Katalogstand bleibt ein Prozessbefund im korrigierbaren Entwurf erhalten. Der Erhaltungs-Export lädt die gespeicherte Quelle. Der explizite Save verwendet die Dokument- und Entwurfsvergleiche des SSP-Editors.

`deriveSspProcessProtection()` in `src/domain/sspProcessProtection.ts` liest Components mit exakt `type: business-process` aus einer SSP-Quelle. Je Prozess liefert die Funktion Quell-UUID und Strukturpfad, Kontextzustand, CIA-Zustand, effektive Werte samt vorhandenen Begründungen und Kategoriebezügen sowie den Risikoanlass. Diagnosen enthalten Codes und Strukturpfade sowie bei der Bewertung je Schutzziel den zugehörigen Schutzzielschlüssel. Die Funktion verändert die Quelle nicht und führt weder Netz- noch Speicherzugriffe aus.

Der Kontext ist `context-complete`, wenn fachliche ID, Titel, Beschreibung, Zweck, eine eindeutig aufgelöste `process-owner`-Zuweisung mit benannten Parteien und Anwendungen oder ein begründeter Nullfall vorliegen. Fehlende Pflichtangaben und die fehlende Definition einer verwendeten eigenen Kategorie ergeben `context-open`; die Kategoriebezeichnung ist optional. Ungültige vorhandene Kategoriebezeichnungen, ungültige Identitäten, doppelte fachliche IDs nach NFC/Trim/Kleinschreibung oder fehlerhafte Referenzen ergeben `invalid`. Gleich normalisierte Kategoriebezeichnungen in verschiedenen Gruppen setzen den Kontext der Prozesse, die eine betroffene Kategorie verwenden, auf `invalid`; gültige CIA-Werte bleiben auswertbar. Komponenten, Rollen, Parteien und Kategoriebezeichnungen werden pro Ableitung einmal indiziert; UUID-Abfragen erhalten Mehrdeutigkeiten und ignorieren Groß-/Kleinschreibung. Die inhaltliche Eignung der Texte und die Vollständigkeit der institutionellen Prozessliste bleiben menschliche Prüfungen.

Je CIA-Ziel gilt ein gültiger direkter Wert `normal` oder `hoch` mit Begründung. Bei eigener Kategorie verlangt der effektive Wert zusätzlich ein gleiches gültiges Mapping mit Begründung; fehlender direkter Wert oder fehlendes Mapping ergibt `unknown`, ein ungültiger vorhandener Zielwert oder Widerspruch `conflict`. Die CIA-Achse ist bei null, ein bis zwei oder drei gültigen Werten `unknown`, `partial` oder `complete`; ein Zielkonflikt ergibt `conflict`. Ein anderes verlässliches `hoch` erhält den Risikoanlass `required` auch bei Kontextlücken oder Zielkonflikten. Nur drei gültige `normal` ergeben `no-high-trigger`; dieser Zustand bewertet ausschließlich den Prozessschutzbedarfsauslöser und schließt andere Risikoanlässe nicht aus.

Das SSP-Ergebnis fasst die erfassten Prozesse zusammen: Kontextfehler und CIA-Konflikte haben auf ihrer jeweiligen Achse Vorrang; eine offene Prozessbewertung hält das Gesamtergebnis offen beziehungsweise teilweise bewertet. Ohne Geschäftsprozesse sind Kontext `unclassified`, CIA und Risikoanlass `unknown`. `targetCoverage()` zählt die eigenständigen Gesamtbewertungen aller Zielobjekte; Prozess-CIA ersetzt keinen Gesamtwert. Die eigenständige Domain-Schnittstelle bewertet keine Leitungsentscheidung oder Reihenfolge und ersetzt weder Schema- noch Exportprüfung.

#### Prozessfreigabe und Übergabe

`src/domain/sspProcessProjection.ts` bildet `process-cia/3` aus SSP-UUID, exaktem `metadata.oscal-version`, Systemcharakteristik, Prozess, referenzierten Anwendungen, verwendeten Kategorieproperties sowie referenzierten Rollen und Parteien einschließlich des transitiven Organisationsabschlusses. Rollen werden nach ID, Anwendungen und Parteien nach kleingeschriebener UUID sortiert; die übrigen Arrays behalten ihre Quellreihenfolge. Ausschließlich Projektproperties `protection-need-level`, `target-object-category` und `effective-target-object-category` an Prozess, Anwendungen und Information Types sowie `process-priority` am Prozess entfallen aus der Projektion. An diesen Pfaden entfällt ein anschließend leeres `props`. `processContentHash()` bildet SHA-256 über UTF-8 von `serializeWorkspaceJsonSorted()` und liefert `process-cia/3:sha-256:<hex>`.

`src/domain/sspProcessApproval.ts` prüft spezifische Aktionen unter `PROCESS_CIA_ACTIONS_SYSTEM` nach lückenloser Sequenz ab 1, eindeutiger UUID, Datum, Begründung und auflösbarer `institution-management`-Verantwortung. Eine Rücknahme nennt die nach Sequenz letzte noch nicht zurückgenommene Freigabe desselben Prozesses; weitere Rücknahmen dürfen ältere überholte Freigaben ausdrücklich zurücknehmen. Eine Rücknahme aktiviert keinen älteren Beleg; der Zustand bleibt bis zu einer neuen Freigabe `withdrawn`. Der Writer normalisiert UTC-Zeitpunkte mit `+00:00` zu `Z` und erhält die Nachkommastellen der Sekunden. Der Leser liefert `missing`, `current`, `stale`, `withdrawn` oder `invalid`. Doppelte fachliche Prozess-IDs verhindern neue Freigaben und eine vollständige Übergabe; eine vorhandene Freigabe bleibt bei unveränderter Projektion und sonst vollständigen Bedingungen aktuell. `validateSspTargets()` sperrt semantisches Schreiben und validierten Export bei ungültigen Aktionsketten.

`processHandoff()` liefert Prozess- und SSP-Identität, Kontext, effektive CIA-Werte mit Gründen, Verantwortungszuweisungen, Kategorien und Mappings, Freigabe, Priorität, separat übergebenen Reihenfolgezustand und Risikoanlass. Nur `context-complete`, CIA `complete` und Freigabe `current` ergeben `status: approved`; sonst nennt `status: provisional` die offenen Achsen. Die Auswertung bezieht sich auf eine Beschreibung in einem SSP.

`WorkspaceStore.saveProcessDecision()` liest den gespeicherten SSP-Stand, friert die Entscheidungsdaten ein und lässt für eine Freigabe den Prozesshash über `reviewTrailInWorker()` berechnen. Der Worker prüft die Klasse-2-Eingangsgrenze und hält die Frist `REVIEW_TRAIL_DEADLINE_MS` ein. Die strukturelle Kettenprüfung löst die Entscheidungsparteien und den Aktionsgegenstand auf; eine nicht berechenbare aktuelle Prozessprojektion ergibt bei intakter Kette `stale` und erlaubt eine Rücknahme ohne Hashberechnung. Der Speicherpfad prüft Schema, Projektregeln und Referenzen und schreibt die Aktion mit Dokument- und Entwurfsvergleich in einer Transaktion. Ein vorhandener Entwurf oder Dokumentzustand `draft` sperrt die Entscheidung. `createWorkspaceDocuments()` ergänzt den transaktionalen Katalogguard. Ein Fehler erhält Dokument, Entwurf und Aktionshistorie; die Prozessentscheidung schreibt keine lokale Prüfspurzeile. Die Aktion dokumentiert eine erklärte Entscheidung ohne Signatur, Identitäts- oder Vollmachtsprüfung.

Jede Prozesszeile im Abschnitt „Geschäftsprozesse“ zeigt einen Freigabe-Chip und im geöffneten Prozess den Block „Leitungsfreigabe“ (`src/features/workspace/ssp/SspProcessApproval.tsx`). Der Block liest den Zustand mit `deriveProcessApproval()` aus dem gespeicherten SSP-Stand und zeigt Fehlt, Aktuell, Überholt, Zurückgenommen oder Ungültig, bei einer gebundenen Aktion Datum, Rolle, Parteinamen, Begründung oder Anlass und den gekürzten gebundenen Hash. Liegt noch keine Freigabe vor und fehlen dem Prozess Kontextangaben oder Schutzziele, zeigt er „Nicht möglich“ mit den fehlenden Angaben und bietet keine Freigabe an. Fehlt im gespeicherten SSP die Rolle `institution-management` mit Titel, sind Freigabe und Rücknahme gesperrt; „Rolle institution-management anlegen“ ergänzt die Rolle im Arbeitsstand, solange weder der gespeicherte Stand noch der Arbeitsstand eine Rolle dieser ID enthält. Fehlt eine benannte Partei vom Typ `person` oder `organization`, öffnet der Dialog trotzdem und bietet „Partei im SSP anlegen“ an; die Bestätigung verlangt eine gewählte Partei. Eine gespeicherte, noch nicht übernommene Entscheidung, ungespeicherte Änderungen, ein automatisch gesicherter Entwurf, eine noch laufende oder fehlgeschlagene automatische Sicherung, ein als `draft` gespeichertes SSP, ein laufendes Speichern und `reviewLocked()` des Katalogstands deaktivieren beide Aktionen mit genanntem Grund. Eine Rücknahme wird angeboten, solange die Kette eine noch nicht zurückgenommene Freigabe enthält, auch im Zustand Zurückgenommen; der Zustand bleibt danach Zurückgenommen. Eine neue Freigabe wird bei Fehlt, Überholt und Zurückgenommen angeboten. Aktionen anderer `system`-Werte erscheinen nicht als Prozessfreigabe.

Die Dialoge in `src/features/workspace/ssp/SspProcessApprovalDialog.tsx` zeigen vor dem Schreiben den gebundenen Stand, die feste Rolle `institution-management`, eine Parteiwahl aus dem gespeicherten SSP und den Hinweis, dass weder Identität noch Befugnis geprüft werden. Die Freigabe berechnet den angezeigten Hash mit `processContentHash()` für den gespeicherten Stand und die gewählte Partei und verlangt eine Begründung; bis der Hash zu diesem Stand und dieser Partei vorliegt, ist die Bestätigung gesperrt. Scheitert die Berechnung, nennt der Dialog den Befund und den Korrekturweg; nach dem Speichern des korrigierten SSP berechnet er den Hash neu. Die Rücknahme nennt die betroffene Freigabe und verlangt einen Anlass. Beide Dialoge nutzen `ConfirmDialog` mit `form`: Der Fokus startet auf der Überschrift, Shift+Tab führt von dort zur letzten Aktion des Dialogs (`src/test/browser/confirmDialogFocus.browser.test.ts`), unterhalb des Breakpoints `desktop` füllt der Dialog den Bildschirm und hält die Aktionsleiste unten fest, nur der Inhalt scrollt. Weist das Bestätigen fehlende Pflichtangaben ab, erhält das erste Feld mit `aria-invalid="true"` den Fokus, dessen Meldung per `aria-describedby` angebunden ist; dasselbe gilt für „Partei speichern“ ohne Namen. „Partei im SSP anlegen“ fügt eine Partei mit Name und Art unter `metadata.parties` ein und speichert das SSP über `useSspEditor().addDecisionParty()`; danach ist die Partei im Dialog gewählt. Speichert das SSP dabei als `draft`, ist die Partei gewählt und der Dialog meldet, dass die Entscheidung bis zu einem technisch gültigen Stand gesperrt bleibt. Ein erneuter Speicherversuch nach einem Fehler aktualisiert dieselbe Partei, statt eine zweite anzulegen. Während eines Schreibvorgangs sind die Eingaben des Dialogs gesperrt; lag der Fokus in den Eingaben, etwa auf „Partei speichern“, steht er solange auf der Dialogüberschrift und kehrt nach einem Fehler an dasselbe Element zurück. Nach einer geschriebenen Entscheidung schließt der Dialog und der Fokus steht auf der Prozesszeile (`summary`), weil der Freigabestand neu gelesen wird und der auslösende Knopf dabei entfällt. `src/test/browser/processApprovalFocus.browser.test.ts` prüft in Chromium die mit Enter bestätigte Rücknahme bei 1440 und 390 px sowie „Partei speichern“ mit angehaltenem Speichern, Tab und Shift+Tab während des Schreibens und Speicherkonflikt bei 1440 und 390 px. Partei, Begründung oder Anlass und eine begonnene Partei bleiben je Dokument, Prozess und Entscheidungsart in `src/state/processDecisionDrafts.ts` im Arbeitsspeicher des Tabs über Routenwechsel erhalten. Schließt `dismissModalDialogs()` den Dialog, etwa beim Suchkürzel, bleiben sie ebenfalls erhalten; `ConfirmDialog` leitet dieses Schließen über `onDismiss` getrennt von „Abbrechen“. `src/test/browser/confirmDialogFocus.browser.test.ts` prüft in Chromium, dass Strg+K und Cmd+K den Formulardialog bei Fokus auf „Abbrechen“ über `onDismiss` schließen und die Suche im App-Kopf fokussieren. „Abbrechen“, ein erfolgreiches Schreiben des abgesendeten Entwurfs, das Löschen des Dokuments, seines Verbunds oder des Arbeitsbereichs und ein Restore, der das Dokument entfernt, verwerfen sie, ein Neuladen der Seite ebenfalls; ein Restore, der das Dokument zurückbringt, lässt sie stehen. `useSspEditor().decideProcess()` weist eine Entscheidung bei offenen Änderungen des Arbeitsstands ohne Schreiben ab und ruft sonst `saveProcessDecision()` mit dem gespeicherten Stand, dem Entwurfsstand und dem Kategorienkontext auf und übernimmt das Ergebnis in den Editor; schlägt das Lesen des neuen Stands fehl, meldet die Prozesszeile die gespeicherte Entscheidung mit diesem Grund. Blockieren offene Eingaben die Übernahme, führt `adopt()` mit `mergeProcessDecision()` (`src/domain/sspSave.ts`) die Aktionskette des geschriebenen Dokuments in den Arbeitsstand ein und übernimmt dessen Speicherstand; die offenen Eingaben bleiben erhalten und lassen sich danach regulär speichern. Eine offene Baseline-Wahl folgt dabei dem übernommenen Speicherstand. Ändert der geschriebene Stand mehr als `metadata.actions`, betreffen die Eingaben selbst die Aktionskette oder liegt ein Entwurf vor, hält der Editor das geschriebene Dokument als `unadoptedDecision`: Freigabestand und Parteiwahl kommen aus diesem Dokument, Freigabe, Rücknahme und validierter Export sind mit Hinweis gesperrt, der Erhaltungs-Export enthält dieses Dokument, und nach jeder Änderung der Eingaben versucht der Editor die Übernahme erneut. Eine während des Schreibens geöffnete SSP-Station desselben Dokuments erkennt den laufenden Schreibvorgang über das Modulregister `decisionWrites` in `useSspEditor.ts` und verfährt nach dem Laden ebenso. `adopt()` in `useDocumentEditor` prüft vor und nach dem Lesen von Entwurf und Bindungen, ob der Editor noch eingehängt ist; eine ausgehängte Station übernimmt das Ergebnis nicht, führt keine Baseline-Wahl nach und plant keinen Autosave. Ein Fehler bleibt im Dialog sichtbar; Dokument und Eingaben bleiben unverändert.

### Profile-Station

Die Station Profile (`src/features/workspace/profile/`) legt Profile an, nimmt Profil-Dateien auf, bearbeitet ihre Importe und exportiert sie. Sie nutzt ausschließlich die Routen der Tabelle oben und den Speicher über `useWorkspace().documents`; einen eigenen Store oder eine eigene Route hat sie nicht.

- **Station:** `VerbundPage` zeigt an der Station `profile` „Neues Profil“ (`NewProfileForm`: Titel, dann Importziel aus „BSI-geprüft“ und „Eigene Daten · kein Integritätsnachweis“) und „Profil-Datei einlesen“ (`WorkspaceFileImport` mit Root-Typ `profile`, über `importClass2OscalDocument()`; ein anderes Root-Modell als `profile` wird nicht aufgenommen).
- **Bearbeitungsansicht:** `DocumentReferenceDetailPage` rendert für Root `profile` `ProfileEditorPage`. Auf dem Desktop liegen Werkzeugleiste (51 px), die Reiter „Importe“ und „Referenzen“, die scrollende Hauptspalte und am Fuß die aufklappbare Diagnoseleiste in der Hauptspalte; rechts steht das Panel „Anforderungspaket“ (360 px) mit Speicherstand, „Export“ (Secondary) und „Speichern“ (Primary). Außerhalb des Desktops steht der Kopf über den Reitern, Diagnoseleiste und eine feste Leiste mit „Paket“ und „Speichern“ am unteren Rand; „Paket“ öffnet das Anforderungspaket mit „Export“ als `BottomSheet`.
- **Arbeitsstand:** `useProfileEditor()` baut auf `useDocumentEditor()` auf. Es liest Dokument, Entwurf und Bindungen beim Öffnen, wendet jede Änderung als Patch aus `src/domain/profileAuthoring.ts` oder `src/domain/profileImportList.ts` auf eine Kopie an und sichert sie 800 ms nach der letzten Änderung über `autosaveDraft()`. Der Editor registriert diese Sicherung mit `registerAutosave()`; jede Navigation weg von der Dokumentroute speichert einen offenen Entwurf deshalb vor dem Routenwechsel und bleibt bei einem Fehler auf der Route.
- **Analyse:** `useProfileAnalysis()` leitet 250 ms nach der letzten Änderung Schema-, Referenz- und Resolutionsbefund, Hinweise und die Anforderungen jedes gebundenen Importziels ab. `workspaceProfileAnalysisSession.ts` hält den gespeicherten Verbund-Basisstand im Arbeitsspeicher der Editorsitzung; `loadProfileAnalysisBasis()` liest Mitglieder und Bindungen, `withProfileAnalysisInput()` setzt die aktuelle Quelle und die ausgehenden Editor-Bindungen je Analyse neu ein. Erfolgreiche Schreiboperationen über `write` (Dokumente, Mitgliedschaften, Bindungen und Verbundmetadaten) und explizites Workspace-Neuladen erhöhen synchron die Analyseversion in `WorkspaceContext.tsx`; `useProfileAnalysis()` reagiert über `analysisRevision` auf diese Invalidierung. Autosave schreibt ausschließlich einen separaten Entwurf und erhält Analyseversion, Basis und laufende Analyse. Der allgemeine Dokumentzugang bleibt bei Autosave und Reload stabil. Änderungen verfügbarer/verifizierter Kataloge und ihres Lieferungsstatus wechseln ebenfalls den Dokumentkontext. Ein ausstehender Lesevorgang mit überholter Version liefert kein Analyseergebnis. Änderungen anderer Tabs werden beim expliziten Neuladen eingelesen. Gebundene BSI-Kataloge fordert die Station über `requestCatalog()` an; der Graph erhält sie erst mit bestandener Hashprüfung.
- **Analyse-Worker:** `src/adapters/profileAnalysisClient.ts` hält höchstens einen lebenden Worker je Editorsitzung. Erfolgreiche Analysen verwenden ihn wieder; eine Änderung bricht eine laufende Anfrage bereits vor dem nächsten Debounce mit `terminate()` ab. Die nächste Analyse erzeugt bei Bedarf einen Ersatz. Anfrage und Antwort tragen eine Request-ID; alte IDs werden verworfen. Die Anfrageart `analyze-session` überträgt die Basis mit den gebundenen Klasse-1-Quellen einmal je Worker-Generation und Basisstand, Folgeanfragen übertragen den Arbeitsstand und die Basiskennung. Ein Ersatz erhält die gültige Basis erneut aus dem Sitzungscache. Unmount und Dokument-/Verbundwechsel geben Cache und Worker frei. Fehler, ungültige Antworten und die 30-Sekunden-Frist (`PROFILE_WORKBENCH_TIMEOUT_MS`) beenden den Worker fail-closed; absichtliche Abbrüche zeigen keinen Fehler für den neuen Arbeitsstand.
- **Worker-Grenze:** Schemastufe und Profile Resolution kompilieren Ajv-Validatoren zur Laufzeit; die CSP des Dokuments (`script-src 'self'`) erlaubt das im Main Thread nicht. Verbundansicht, unabhängige Profilanalyse und Exporte laufen über `src/adapters/profileWorkbench.ts` als Einmal-Worker mit den Anfragearten `view`, `analyze`, `export` und `ssp-export`; der Adapter beendet sie nach Antwort, Fehler oder 30 Sekunden. Der gemeinsame Modul-Worker `src/workers/profileWorkbench.worker.ts` akzeptiert Nachrichten mit leerem oder eigenem Origin und verarbeitet Sitzungsanfragen nacheinander. Sein einziger Netzbezug ist der Modulabruf des Schema-Chunks derselben Origin; er löst keine Dokumentverweise auf und führt keine Speicher- oder Dateioperation aus. Ohne `Worker`-API läuft dieselbe Ableitung im Main Thread; veraltete Ergebnisse werden verworfen, synchrone Berechnungen sind dort nicht hart unterbrechbar.
- **Speichern und Export:** „Speichern“ schreibt über `saveDocument()` die Quelle aus `commitExplicitSave()` mit dem vollständigen ausgehenden Bindungssatz. Besteht die Quelle die Schemaprüfung über das Klasse-2-Importgate, wird das Dokument `export-ready` („Gültig“), sonst `draft`. „Export“ ist nur bei `export-ready` ohne ungespeicherte Änderung bedienbar und lädt die Datei `profile.json` herunter, die `exportProfileDocument()` im Worker erzeugt. „Profil löschen…“ löscht nach Bestätigung über `deleteDocument()` Dokument, Entwurf und Bindungen.

Das Statuswort der Bearbeitungsansicht ist „Entwurf“, solange das Dokument `draft` ist oder der Arbeitsstand vom gespeicherten Dokument abweicht, sonst „Gültig“. Die Seite setzt den festen Titel `PAGE_TITLES.workspaceDocument`; Profiltitel, Dokument-UUID und `href` erscheinen nur im Seiteninhalt.

## Katalog-Browser-Grenzen

`src/features/catalog/CatalogBrowser.tsx` ist der Composer des Katalog-Browsers. Er bindet Router, Katalog- und Filterzustand aneinander, bestimmt den Practice-/Topic-Scope, hält Breakpoint- und Panelbreitenzustand und komponiert Liste, Toolbar und Seitenleisten. Direkte CSV-Downloads und imperative Zugriffe auf `document.body` gehören nicht zu dieser Grenze.

Breakpoint-abhängige UI wird über `useMediaQuery(DESKTOP_QUERY)` (`isDesktop`) bedingt **gemountet**, nicht per CSS versteckt — zu jedem Zeitpunkt ist nur der passende Teilbaum im DOM. Zwei Ausnahmen: Die mobile Detailseite blendet Toolbar und Liste per `hidden` aus, statt sie abzubauen, und baut nur die mobilen Filter- und Export-Sheets ab (siehe „Mobile Detailseite“); kleine stateless Buttons dürfen bei `desktop:hidden` bleiben, da sie keinen schweren Teilbaum doppelt mounten. Das Tablet-Inline-Panel (ab `md`, außerhalb des Desktops) folgt der Mount-Regel: Es steht nur mit gewählter Kontrolle im DOM (`isTablet`, Fokus- und Escape-Vertrag in `useTabletDetailPanel`, ohne Modal-Lifecycle). Desktop ist, was mindestens `64rem` breit ist und kein Touch als Eingabemöglichkeit meldet: `DESKTOP_QUERY` in `src/hooks/breakpointQueries.ts` ist `(width >= 64rem) and (not (any-pointer: coarse))`, `COMPACT_QUERY` ihre Negation. `OWN_SCROLL_AREA_QUERY` (`(width >= 46.5rem)`) entspricht Tailwinds `md`, das `@theme` in `src/index.css` auf `46.5rem` setzt (744 px bei 16 px Standardschrift). Die Tailwind-Varianten `desktop:` und `compact:` in `src/index.css` tragen `DESKTOP_QUERY` und `COMPACT_QUERY` wortgleich, ebenso der Block der Navigationsschublade; `lg:` steht nur für rein breitenabhängige Darstellung (Tastaturhinweis und Abstände der Suche im App-Kopf, Größe von `type-page-title`). `src/hooks/breakpointQueries.test.ts` hält Konstanten und CSS gleich und prüft, dass keine weitere `lg:`-Klasse einen Desktop-Zustand ausdrückt. `rem` in Media Queries hängt an der Browser-Standardschrift; bei vergrößerter Schrift verschieben sich Abos und `md:`-/`desktop:`-Klassen deshalb gemeinsam, und der gemountete Teilbaum passt stets zu den sichtbaren Klassen. `src/test/browser/largeDefaultFont.browser.test.ts` prüft in Chromium bei 20 px Standardschrift (`setBrowserFontSize`, `browserFontSize.ts`, CDP `Page.setFontSizes`) und 1100 px Breite, dass Katalog- und Suchseite konsistent mobil sind: keine verborgene Desktop-Tabelle, sichtbare mobile Liste, genau ein Export-Zugang.

Das mobile Suchfeld auf `/suche` verwendet unter `sm` 16 px Schrift (`text-base sm:text-sm`), damit iPhone-Safari beim Fokussieren die Seite nicht automatisch vergrößert und den Zoom in die anschließende Kontrollansicht mitnimmt. Ab `sm` beträgt seine Schrift 14 px. Das Viewport-Meta erlaubt Pinch-Zoom. `src/test/browser/searchInputFontSize.browser.test.ts` misst mit dem App-Stylesheet die berechnete Schriftgröße vor und nach Fokus, die Icon-Zentrierung und den Textabstand bei mobilen Breiten sowie die 14-px-Schrift unmittelbar ab `sm`.

Die sichtbare Bereichsüberschrift der Toolbar nennt nur den Namen der gewählten Praktik oder des Themas, etwa „Notfallvorsorge“ für NOT.3; der Dokumenttitel trägt Kennung und Name („NOT.3: Notfallvorsorge | …“). Beide liefert `describeCatalogScope` (`catalogScopeTitle.ts`).

| Baustein | Verantwortung |
|----------|----------------|
| `useControlNavigation` | Löst Control-Route, Listenscope und Not-found-Zustand auf und erhält Push-/Replace-Semantik sowie Query-Parameter. Routerwerte einschließlich `location.state` und `NavigateFunction` werden injiziert; der Hook verwendet keine Router-Hooks. |
| `useControlSelection` | Verwaltet die markierten Control-IDs. Der Hook ist scope-agnostisch: Er liefert synchron eine leere Auswahl, sobald sich der von außen übergebene `scopeId`-Wert ändert. `CatalogBrowser` übergibt dafür ausschließlich den `catalogKey`, sodass die Auswahl bei Themen-/Practice-Navigation und Cross-Referenz-Sprüngen innerhalb desselben Katalogs erhalten bleibt und nur bei einem echten Katalogwechsel geleert wird. |
| `CatalogToolbar` | Stellt Titel, Counts, Auswahlmodus sowie Filter- und Exportzugänge aus Props zusammen und mountet Filter-Sheet, Export-Menü und Export-Sheet breakpoint-conditional über `isDesktop`. Ihre Überschrift ist Rückkehrziel beim Schließen der mobilen Detailseite. Unter `sm` steht die Überschrift über die volle Breite (bis zu zwei Zeilen mit Umbruch und Silbentrennung); darunter folgen links Anzahl und „Filter zurücksetzen“, rechts Auswahl, Filter und CSV als mindestens 44 px hohe und breite Schalter, deren letzter am Viewport-Rand endet. Ab `sm` gilt die einzeilige Anordnung, ab `md` die feste Höhe von 51 px. |
| `CatalogMobileList` | Rendert die mit `useRowWindow` gefensterte Trefferliste außerhalb des Desktops mit Auswahlmodus und Auswahlleiste; ab `md` trägt sie einen eigenen Scrollbereich, darunter scrollt das Dokument. |
| `CatalogExportMenu` | Besitzt den Desktop-Menüzustand, Outside-Click, Escape, Autofokus und die Desktop-Exportaktionen. Ein äußeres `mousedown` schließt das Menü und lässt die native Textauswahl zu. Der anschließende primäre Klick auf dasselbe statische Ziel gibt den Fokus nur bei kollabierter Textauswahl und Fokus auf `body` zum Trigger zurück. Jeder weitere `mousedown` verwirft die vorgemerkte Rückgabe. Das Mount-Gate liegt beim Aufrufer (`isDesktop`). |
| `CatalogMobileFilterSheet` | Besitzt Trigger, Sichtbarkeit und den „Schließen“-Button mit aktueller Trefferzahl im Kopf des `FilterPanel` (`headerAction`). Rendert das Panel in `BottomSheet` mit `draggable` und `labelledBy` auf die Überschrift „Filter“. Der Trigger zeigt bei `activeCount > 0` ein Zähler-Badge und nennt die aktive Auswahlzahl in seinem zugänglichen Namen. |
| `CatalogMobileExportSheet` | Besitzt Trigger, Sichtbarkeit, Überschrift „Exportieren als CSV“, „Schließen“-Button im Kopf und mobile Exportaktionen. Rendert den Inhalt in `BottomSheet` ohne Ziehgeste und mit `labelledBy` auf die Überschrift. Der Trigger ist ein Icon-Schalter mit dem Namen „CSV exportieren“. |
| `BottomSheet` | Kapselt `ModalPortal`, Dialog, `useModalDialog`, Escape, Backdrop, Scroll-Lock und `DialogNavigationStatus`. Bei `open === false` rendert es nichts. `draggable` aktiviert `useBottomSheetDrag` an der Griffleiste. Beide Sheets nutzen eine Deckkraft von 0,3 auf der Backdrop-Hülle und eine schwarze Tönung als Kind. |
| `CatalogMobileSelectToggle` | Auswahl-Schalter außerhalb des Desktops mit `IconListChecks` (Lucide `list-checks`) und `aria-pressed`; aktiv zeigt er die Glyphe in Akzentfarbe auf einer 36-px-Tönung. Katalog und Suche verwenden denselben Baustein. |
| `CatalogSelectionChip` | Zähler-Chip „n ausgewählt“ mit Aufheben-Kreuz für Katalog und Suche. Er entfällt im mobilen Auswahlmodus, weil dort die Auswahlleiste die Zahl trägt. Ohne Auswahlmodus, etwa bei einer am Desktop markierten Auswahl nach dem Verkleinern des Fensters, bleibt er auf jeder Breite sichtbar; unter `sm` steht er in der Zeile mit Anzahl und Aktionen. |
| `CatalogMobileSelectionBar` | Exportiert die mobile Auswahl und beendet anschließend den Auswahlmodus. Links steht „Fertig“, rechts „Export“ mit Zähler; Icon und Zähler tragen die Akzentfarbe. Im Auswahlmodus ist der Zähler die einzige sichtbare Angabe der Auswahlzahl, weil der Zähler-Chip dort entfällt. Der Button nennt sie in seinem zugänglichen Namen, eine unsichtbare Live-Region sagt Änderungen an; ohne Auswahl ist der Export deaktiviert. |
| `CatalogDesktopSidebar` | Kapselt Filter-/Detaildarstellung und die veränderbare Desktop-Panelbreite; der Breitenzustand bleibt beim Composer. |
| `CatalogDetailPanel` | Baut eingehende Links und Parent-/Child-Beziehungen auf und versorgt `ControlDetail`. |
| `useTabletDetailPanel` | Besitzt Fokus- und Escape-Vertrag des Tablet-Inline-Panels (GSPP-514): Öffnen und jeder Wechsel zu einer verknüpften Kontrolle fokussieren die Detailüberschrift, Schließen gibt den Fokus an die auslösende Zeile zurück. Das Panel ist nicht modal — keine Fokusfalle, kein `inert`, keine Scroll-Sperre; Escape schließt nur aus dem Panel oder vom `body`. |
| `CatalogDetailPage` | Zeigt das Detail unterhalb `md` als Seite im Dokumentfluss (`ControlDetail` mit `layout="page"`), ohne Overlay und ohne Scroll-Sperre. |
| `useDocumentDetailPage` | Besitzt Scroll-, Fokus- und Escape-Vertrag der mobilen Detailseite (siehe unten). |

### App-Kopf und Kontextwahl

Der App-Kopf (`HeaderBar`) trägt Marke, Katalogsuche und auf dem Desktop links neben der Marke den Bereichswechsel sowie rechts den Kontext `context`, im Arbeitsbereich den Verbundpfad (siehe Bereiche und Arbeitsroutenraum). Unter `sm` (640 px) steht die Suche als Lupen-Link auf `/suche` (44 × 44 px, ohne Fläche); Menü- und Lupen-Icon liegen auf der 16-px-Flucht. Ab `sm` folgt das Suchfeld, auf dem Desktop direkt nach Marke und Bereichswechsel; der Tastaturhinweis ⌘K/Ctrl+K erscheint erst ab `lg` (rein breitenabhängig), das Tastenkürzel selbst gilt auf allen Breiten. Ist das Suchfeld ausgeblendet (unter `sm`), führt das Kürzel auf `/suche` mit dem Navigationszustand aus `src/app/searchFocus.ts`, und `SearchPage` fokussiert ihr eigenes Eingabefeld; steht die Seite schon auf `/suche`, bleibt die Anfrage `q` erhalten und der Verlaufseintrag wird ersetzt. Der Zustand bleibt im Verlaufseintrag, fokussiert wird aber nur bei der Navigation durch das Kürzel: Browser-Zurück, Browser-Vorwärts und Neuladen stellen den Eintrag als `POP` wieder her (`useNavigationType()`) und lassen den Fokus, wo er ist. Ist das Suchfeld sichtbar, gibt das Kürzel zuerst den App-Kopf frei (`onUncover`): Verdeckt die offene mobile Schublade das Feld (ab `sm` außerhalb des Desktops, `obscured`), schließt es die Schublade und fokussiert das Feld, sobald es nicht mehr `inert` ist; verschiebt eine Öffnen-Geste den App-Kopf erst als Vorschau, beendet es sie samt ihrer Berührung und fokussiert das Feld sofort. Die Suchseite hat ab `sm` kein eigenes Eingabefeld. Der Markenlink trägt keinen eigenen `aria-label`, sein zugänglicher Name ist der sichtbare Text (WCAG 2.5.3).

Trefferflächen von Links und Filterlabels folgen derselben Bedingung wie das Katalog-Layout: Außerhalb des Desktops (`DESKTOP_QUERY`) messen die Titellinks der Vokabularübersicht, der Quellenlink der Vokabularseite und die `CheckboxLabel`-Zeilen der Filter mindestens 44 × 44 px, die Footerlinks mindestens 32 px Höhe und 44 px Breite; keines dieser Ziele überlappt ein anderes. Auf dem Desktop gilt WCAG 2.5.8 mit mindestens 24 px Höhe. Tablets mit Touch erhalten diese Zielgrößen auch ab `64rem` Breite. Dafür trägt jede Zeile der Übersicht nur den Titellink mit `min-h-11` und die Eintragszahl, einzeilig auch mobil (Zeilenhöhe bei 16 px Standardschrift mobil rund 53 px, auf dem Desktop rund 51 px, dort bestimmt die zweizeilige Eintragszahl die Höhe); der Link auf die Upstream-Datei steht auf der Vokabularseite an der Stelle des Dateipfads unter der Überschrift, ebenfalls mit `min-h-11` außerhalb des Desktops, und bricht lange Pfade mit `overflow-wrap:anywhere` um, damit bei 200 % Standardschrift kein Seitenüberlauf entsteht. Die Footerlinks tragen `min-h-8` und `px-2` bei einer um `-mx-2` zurückgenommenen Gruppe, damit der sichtbare Text an der Seitenflucht bleibt, und der Footer trägt auf dem Desktop nur `py-2`, seine Höhe beträgt dort rund 40 px. Außerhalb des Desktops trägt er nur `py-1` und keinen Zeilenabstand; die 32-px-Ziele stoßen dort aneinander, ohne zu überlappen. Bei 390 px stehen die Footerlinks in drei Zeilen, der Footer ist dort 105 px hoch. `src/test/browser/targetSize.browser.test.ts` prüft WCAG 2.5.8 mit der Regel `target-size` von `axe-core` bei 320, 390, 768, 1023, 1024 und 1440 px, und zwar für Vokabularübersicht, Footer und Filterlabels ebenso wie für die Vokabularseite (`practices.csv`). Daneben prüft er für Übersicht, Footer und Filterlabels die Zielmaße (44 px, Footer 32 px Höhe) und die Überlappungsfreiheit, für den Quellenlink der Vokabularseite seine Höhe (mindestens 44 px außerhalb des Desktops, sonst mindestens 24 px), und für beide Seiten die Trefferflächen an den Rändern bei 390 px sowie den Seitenüberlauf bei doppelter Standardschrift; die Vokabularseite rendert dabei mit dem längsten Dateipfad (`target_object_categories.csv`).

`CatalogSwitcher` (`src/app/CatalogSwitcher.tsx`) bildet den 51 px hohen Kopf des Katalog-Explorers und dessen Scrollbereich. Der Auslöser zeigt „Katalog“ über dem Kurztitel aus `catalogShortTitle` (`src/features/catalog/catalogShortTitle.ts`, wörtliche Ausschnitte der Originaltitel, sonst der Verzeichnistitel). Sein zugänglicher Name lautet „Katalog ‹Kurztitel› wechseln“, der vollständige Titel ist seine Beschreibung. `aria-expanded` und `aria-controls` verknüpfen ihn mit der Liste „Verfügbare Kataloge“. Geöffnet steht die Liste im Scrollbereich über dem Katalogbaum. Ihr Kopf nennt die Zahl der Kataloge und die Spalte „Kontrollen“. Jede Zeile zeigt den Titel auf höchstens zwei Zeilen und die Kontrollzahl rechtsbündig. Eine einzeilige Zweitzeile nennt „Geöffnet“ beim aktiven Katalog sowie „Norm“ und „Zielgruppe“, wo das Verzeichnis sie trägt. Der volle Text bleibt im zugänglichen Namen und in der Beschreibung der Zeile. „Geöffnet“ und `aria-current` kennzeichnen den aktiven Katalog. Seine Schaltfläche schließt die Liste und erhält die Route. Die übrigen Kataloge sind Links auf ihre kanonische Startansicht (`buildCatalogUrl`). Ist der gewählte Katalog in `catalogs` noch nicht geladen, startet die Auswahl `requestCatalog` oder nach einem Fehler `retryCatalog` und navigiert erst, wenn der Katalog geladen ist. Bis dahin zeigt die Zeile „Katalog wird geladen…“ und hält den Fokus: Kopfzeile und Liste unterdrücken beim `mousedown` den Fokuswechsel, sodass weitere Zeigerklicks auf Zeilen, Listenkopf oder Ränder ihn nicht verschieben; die übrigen Zeilen einschließlich der Zeile des geöffneten Katalogs sind `aria-disabled`. Escape bricht das Warten unabhängig vom Fokus ab, auch nach einem Klick in den Katalogbaum oder den Hauptbereich: Solange der Schnellwechsel wartet, empfängt er Escape in der Capture-Phase am `window` und damit vor der Schublade und den Detail-Handlern am `document`. Nur ein offener modaler Dialog (`aria-modal="true"`), ein offenes Menü (`role="menu"`) oder ein offener Tooltip (`role="tooltip"` ohne `hidden`) behält Escape; der Tooltip schließt dann, und erst das nächste Escape bricht den Wechsel ab. Liste und mobile Schublade bleiben beim Abbruch offen. Scheitert das Laden, bleibt der aktive Katalog geöffnet, und unter der Zeile stehen der Fehler und „Erneut versuchen“. Eine Statusregion, die nur bei offener Liste existiert, meldet Laden, Abbruch und Fehler. Schließt die Liste, verwirft sie Warten und Fehler. Die Schaltfläche „Erneut versuchen“ hat bei 16 px Standardschrift eine Mindesthöhe von 44 px.

Die Seitenleiste behält beim Öffnen ihre eingestellte Breite. In der mobilen Schublade steht der Schnellwechsel unter dem Bereichswechsel. Die Liste ist einspaltig, hat mindestens 44 px hohe Zeilen und scrollt mit dem Katalogbaum. Tab führt vom Auslöser durch die Liste in den Baum. Pfeil nach unten am Auslöser öffnet die Liste und fokussiert den aktiven Katalog; Pfeiltasten, Pos1 und Ende bewegen den Fokus in der Liste. Escape in der Liste oder am Auslöser schließt die Liste und fokussiert den Auslöser; ist ein Tooltip offen, schließt das erste Escape nur ihn. Bei Auswahl eines anderen Katalogs schließt die mobile Schublade mit dem Routenwechsel. Der Fokus geht auf die Katalogüberschrift, sobald sie verfügbar ist, oder zunächst auf den Hauptbereich. `CatalogToolbar` setzt den Kurztitel des Katalogs vor die Überschrift („DIVA /“) und verknüpft ihn per `aria-describedby`. Unter `sm` bricht eine Überschrift, die nicht mehr in dieselbe Zeile passt, unter den Kurztitel um.

Das Menüsymbol im App-Kopf, der Schnellwechsel und die Verbundwahl verwenden programmatisch gesetzten Fokus. Ihr Fokusring hängt deshalb an der Tailwind-Variante `kbd-focus` aus `src/index.css`: `:focus-visible`, außer `<html>` trägt `data-input-modality="pointer"`. `useInputModality` (`src/hooks/useInputModality.ts`), einmal in der `AppShell` aufgerufen, setzt das Attribut in der Capture-Phase bei `pointerdown` auf `pointer` und bei `keydown` auf `keyboard`; `keydown` von Shift, Strg, Alt oder Meta allein ändert es nicht. Ohne Attribut gilt allein `:focus-visible`.

Der Inhaltscontainer der `AppShell` begrenzt Überlauf mit `desktop:overflow-hidden` nur bei persistenter Desktop-Navigation. Im kompakten Layout bleibt der über den Inhaltscontainer hinausragende Drawer-Kopf sichtbar und erreichbar. `src/test/browser/drawerScopeSwitcher.browser.test.ts` prüft den echten `CatalogProvider` mit der AppShell auf Desktop und Touch-Profilen von 320 bis 1376 CSS-px. Geprüft werden Titelumbruch, der aktive Eintrag, Trefferflächen, Tastaturführung, Katalogwechsel und die Rückkehr im Browser-Verlauf. Bei 390 und 1366 CSS-px prüft er mit zurückgehaltenem DIVA-Abruf, dass Escape nach einem Mausklick auf die freie Fläche unter der Liste den Wechsel abbricht; Route, Liste und bei 390 px die Schublade bleiben unverändert. Bei 1366 CSS-px prüft er auf der Detailroute von ARCH.1.1 mit zurückgehaltenem DIVA-Abruf und Fokus auf der DIVA-Zeile, dass das erste Escape nur den per Maus geöffneten Tooltip „Ergebnis“ schließt und das zweite den Wechsel bei geöffneter Liste abbricht.

Die Sichtbarkeitsprüfung des Header-Suchfelds verwendet `checkVisibility()`, soweit der Browser die Methode bereitstellt. Andernfalls entscheiden die tatsächlichen Layoutboxen (`getClientRects().length`), sodass das Tastenkürzel auch in älteren Browsern dieselbe CSS-Sichtbarkeit berücksichtigt.

### Tastatursteuerung des Katalogbaums

`TreeNav` hat einen benannten `tree` mit genau einem Tab-Einstieg auf einem sichtbaren `treeitem`. Fokus, `aria-selected` und bei Eltern `aria-expanded` liegen auf derselben Button-Zeile mit `role="treeitem"`; ihr zugänglicher Name enthält nur ihre eigenen Texte. Die umgebenden Listenelemente tragen `role="none"`. Ein geöffnetes Eltern-Treeitem besitzt die benachbarte `group` ausdrücklich über `aria-owns`, sodass Nachfahren semantisch zum Elternknoten gehören, ohne dessen Zeilennamen zu verlängern. `useTreeNavigation` leitet die sichtbare Reihenfolge aus den expandierten Knoten ab. ↑/↓ bewegen den Fokus ohne Umlauf zum vorherigen/nächsten sichtbaren Eintrag, Pos1/Ende zum ersten/letzten. → öffnet einen geschlossenen Elternknoten oder fokussiert bei geöffnetem Knoten dessen erstes Kind. ← schließt einen geöffneten Elternknoten oder fokussiert den Elternknoten. An einer Baumgrenze bleibt der Fokus stehen. Tab und Umschalt+Tab verlassen den Baum regulär; der nächste Einstieg verwendet den zuletzt fokussierten sichtbaren Knoten.

Pfeiltasten verändern weder Auswahl noch URL. Enter, Leertaste und Klick aktivieren die Zeile: Eltern öffnen/schließen, und Einträge mit ID wählen zugleich ihr Navigationsziel. Gruppen ohne ID sind expandierbar, navigieren nicht und tragen kein `aria-selected`. Eine neue Routenauswahl öffnet ihre Vorfahren automatisch; manuelles Kollabieren bleibt bei unveränderter Auswahl möglich. Verschwindet der aktive Knoten, wird der Tab-Einstieg auf den nächsten sichtbaren Vorfahren, ersatzweise die sichtbare Auswahl oder den ersten Eintrag, gelegt. Ein durch Entfernen verlorener Baumfokus wird nur innerhalb eines nicht inerten Baums repariert; eine Routenseite oder die mobile Schublade behalten ihre eigene Fokusführung. AppShell übergibt den aktiven Katalogschlüssel an TreeNav. Bei dessen Wechsel werden Expansion und Tab-Einstieg zurückgesetzt und die Zeilen mit katalogbezogenen Schlüsseln neu aufgebaut; der Hook behält den vorigen Fokusträger zur Reparatur eines verlorenen Baumfokus. Externer Fokus wird nicht verschoben. Alle Kürzel-Badges einer Geschwistergruppe sind so breit wie deren längstes Kürzel (`prefixLength` in `ch`, zuzüglich `0.5rem` Padding); der Fokusring liegt innen (`focus-visible:ring-inset`). Komponenten- und Chromium-Tests prüfen verschachtelte Daten, Gruppen ohne ID, Fokus-Lifecycle sowie den realen gepinnten BSI-Katalog im Desktop- und Drawer-Kontext.

### Lesetypografie

Die Baumzählungen verwenden `catalog-badge-text` aus `src/index.css` mit `text-xs` (`0.75rem`, bei 16 px Standardschrift 12 px), mittlerer Schriftstärke und Tabellenziffern. `catalog-prose-text` begrenzt Fließtext auf `60ch`: Start- und Infoseiten verwenden die Klasse an ihren Prosaabsätzen, die Detailansicht über `detailProseClass` in `src/features/catalog/ControlVocabularyPrimitives.tsx` an Anforderungen, Umsetzungshinweisen und Anforderungsdetails. Die Breite folgt der jeweiligen Schrift und bleibt durch den umgebenden Container begrenzt.

### Landmarks

`src/app/AppShell.tsx` rendert `<main id="main-content">` und den globalen Footer als getrennte Landmarks in derselben rechten Flex-Spalte. Der Footer mit Rolle `contentinfo` liegt außerhalb von `<main>`; sein Container, `<main>` und im Arbeitsbereich der Container der `StationStrip` darüber tragen jeweils `mobile-nav-push` und sind bei offener mobiler Schublade `inert`. Die linke Seitenleiste heißt zugänglich im Katalogbereich „Katalog-Explorer“, im Arbeitsbereich „Navigation“; `CatalogDesktopSidebar` heißt bei geöffnetem Detail „Kontrolldetails“, sonst „Katalogfilter“. Die letzte Kopfzelle in `ControlTable` enthält die Beschriftung „Details öffnen“ mit `sr-only`; die Navigationsspalte bleibt durch `<col className="w-8">` begrenzt. `startsOpenGesture` in `src/hooks/mobileDrawerGesture.ts` erlaubt Gestenstarts in Main, Header und Footer; die Ausnahmen für Eingabefelder, feste Ebenen und waagerecht scrollbare Bereiche gelten für alle drei Flächen. `mobileDrawerTouch.browser.test.ts` öffnet den Drawer über eine Chromium-Touch-Geste im globalen Footer und prüft dessen Inert-Isolation sowie die erhaltene Scrollposition.

### Mobile Navigation

Außerhalb des Desktops (`DESKTOP_QUERY`: mindestens `64rem`, bei 16 px Standardschrift 1024 px, und ohne Touch) besitzt die offene Navigationsschublade Escape in der Capture-Phase am `document`, ebenso eine Öffnen-Geste, die sie erst als Vorschau zeigt. `useGlobalEventListener` registriert standardmäßig in der Bubble-Phase; seine optionale Capture-Einstellung wird bei Anmeldung und Cleanup identisch verwendet. Die Schublade verhindert die Standardaktion und stoppt die Weitergabe, bevor darunterliegende Detail- oder Sheet-Handler reagieren, unabhängig von deren Registrierungsreihenfolge. Ausgenommen sind Ereignisse aus einem offenen Menü (`role="menu"`) oder aus dem offenen Katalog-Schnellwechsel. Wartet der Schnellwechsel auf einen Katalog, erreicht Escape die Schublade nicht, sondern bricht das Warten ab. Im Schnellwechsel schließt Escape zuerst die Katalogliste und fokussiert deren Auslöser. Ein weiteres Escape schließt die Schublade. Sie schließt und setzt den Fokus mit `preventScroll` auf das Menü-Symbol im App-Kopf zurück. Eine Vorschau beendet Escape samt ihrer Berührung (`cancel` aus `useMobileDrawerSwipe`), ohne den Fokus zu verschieben; weitere Ereignisse dieser Berührung bleiben ohne Wirkung, ihr Loslassen öffnet die Schublade also nicht. X, Abdunklung, Navigationsauswahl und ein Katalogwechsel in der Kontextwahl verwenden denselben Schließübergang zum Menüsymbol. Verlässt die Navigationsauswahl eine offene mobile Detailseite und zeigt einen anderen Themen- oder Praktikbereich, setzt `useDocumentDetailPage` den abschließenden Fokus auf dessen Bereichsüberschrift und startet die Liste oben. Auf dem Desktop bleibt die Fokusführung der persistenten Navigation erhalten. Beim bloßen Schließen per Escape, X oder Abdunklung bleibt das Detail dahinter offen; ein weiteres Escape am Menüsymbol bleibt außerhalb des Detail-Geltungsbereichs. Erst Escape aus dem Detail oder vom `body` schließt es regulär. Der Menübutton meldet den Zustand mit `aria-expanded` und verweist über `aria-controls` auf die stabile ID der Schublade. Schublade und Abdunklung sind außerhalb des Desktops weder fest noch sticky, sondern liegen absolut im Inhaltsbereich und reichen um die Höhe des App-Kopfs über ihn hinaus: Ein festes oder sticky Element bis zum unteren Bildschirmrand ließe Safari seine Leiste mit einer undurchsichtigen Fläche füllen. Die Schublade beginnt an der Dokumentposition, die beim Öffnen galt, liegt also am oberen Bildrand über dem App-Kopf und ist so hoch wie der sichtbare Bereich (`100dvh`); darunter liegt unter Safaris schwebender Leiste die Shell frei, die deshalb bei offener Schublade weiß ist (`data-[mobile-nav=open]:bg-white`, überblendet mit `--mobile-nav-motion`); solange sie offen ist, sperrt `useScrollLock` das Dokument, damit sie dort bleibt (`useMobileDrawerPlacement`). Beim Hinausgleiten ist das Dokument frei; die Schublade folgt dabei der Dokumentposition und bleibt so am oberen Bildrand, auch wenn die neue Seite einer Navigationsauswahl im selben Commit nach oben scrollt. Das Hinausgleiten endet mit `transitionend` oder `transitioncancel` ihrer `translate`-Transition, sofern danach keine weitere läuft (etwa die umgekehrte nach einem Schließen während des Hereingleitens), ohne Überblendung sofort; läuft im nächsten Frame keine solche Transition, etwa weil die Schublade vor dem ersten Frame wieder geschlossen wurde, endet es dort. Danach liegt die geschlossene Schublade wieder oben, damit sie eine danach kürzere Seite nicht verlängert. Wechselt die Ansicht während des Hinausgleitens zum Desktop, endet es sofort, und die Schublade liegt auch nach der Rückkehr oben. Wechselt bei offener mobiler Schublade der Scroll-Eigentümer (`OWN_SCROLL_AREA_QUERY`, 46,5rem) oder kehrt die Ansicht vom Desktop zurück, setzen `AppShell` und `useMobileDrawerPlacement` den gespeicherten Versatz synchron auf `0`; Schublade und Dokument beginnen oben: Ab `md` scrollt das Dokument nicht, und der Browser setzt seine Position zu einem nicht vorhersagbaren Zeitpunkt auf 0; nur dieser Wert bleibt danach stabil. `src/test/browser/mobileDrawerLayout.browser.test.ts` prüft in Chromium, dass bei offener Schublade weder sie noch ein Nachfahre noch die Abdunklung fest oder sticky ist, dass sie auch nach vorherigem Scrollen und nach einem Wechsel über `md` und zurück vom oberen bis zum unteren Rand reicht, dass das Mausrad die Seite nicht bewegt, dass die hinausgleitende Schublade bei einem Sprung der Seite nach oben am oberen Bildrand bleibt, dass eine vor dem ersten Frame wieder geschlossene Schublade oben liegt, dass ein Wechsel über `md` und zurück während des Hinausgleitens eine verkürzte Seite nicht verlängert und dass das Dokument nach dem Schließen frei und nicht verlängert ist. `src/test/browser/mobileDrawerRotation.browser.test.ts` prüft in Chromium auf einem Touchprofil die Rotation von 390×844 auf 844×390 und zurück nach 420px Dokument-Scrollen bei offener Schublade: Sie reicht vom oberen bis zum unteren Viewportrand, ihr Schließen-Button ist per `elementFromPoint` erreichbar, und nach Schließen und erneutem Öffnen erfasst sie die neue Dokumentposition. Eine geschlossene mobile Schublade bleibt für die vorhandene Transition gerendert, ist jedoch per `inert` weder fokussierbar noch im Barrierefreiheitsbaum erreichbar. Beim Öffnen setzt die Shell den Fokus mit `preventScroll` auf den Menübutton, bevor der Hauptinhalt `inert` wird oder ein bereits geöffnetes Sheet abgebaut wird; damit erhält auch ein Safari-Klick ohne nativen Button-Fokus ein sichtbares Fokusziel. Solange die mobile Schublade offen ist, ist der Hauptinhalt per `inert` aus Tastatur- und Screenreader-Navigation genommen. So können dort keine Filter- oder Export-Sheets hinter der Schublade geöffnet werden. Außerhalb des Desktops trägt der App-Kopf nur Marke und Suche; Bereichswechsel und Kontextwahl liegen in der Schublade selbst. Weil die offene Schublade ihn mitschiebt und Marke, Suchfeld und Lupe dabei ganz oder teilweise rechts aus dem Bild geraten, sind diese Steuerungen dann ebenfalls `inert` (`obscured` an `HeaderBar`); bedienbar bleibt nur der sichtbare Menübutton, und Tab führt von ihm direkt in die Schublade. `src/test/browser/mobileDrawerLayout.browser.test.ts` prüft in Chromium bei 402 px und 700 px, dass Tab vom Menübutton nur sichtbare Ziele in der Schublade erreicht (GSPP-497). Jede Routenänderung schließt die Schublade, auch eine aus dem App-Kopf (Marke, Lupe, Suchfeld) oder über Browser-Zurück; eine Öffnen-Geste, die die Schublade erst als Vorschau zeigt, endet ebenso (`routeKey` in `useMobileDrawerSwipe`), gibt Scroll-Sperre und Gestenvariablen frei, und weitere Ereignisse derselben Berührung bleiben auf der neuen Seite ohne Wirkung. Lag der Fokus dabei in der Schublade, setzt die Shell ihn mit `preventScroll` auf das Menü-Symbol, es sei denn, die neue Seite hat ihn bereits in den Hauptbereich gesetzt (etwa `useDocumentDetailPage` auf die Detailüberschrift); lag er außerhalb, etwa auf dem auslösenden Link im App-Kopf, bleibt er dort. Auf dem Desktop sind Hauptinhalt und Seitenleiste ohne `inert` bedienbar; die Navigation besitzt dort keinen mobilen Escape-Handler. Schublade (`@media` mit `COMPACT_QUERY` in `src/index.css`) und persistente Navigation (`isPersistentNav`, `DESKTOP_QUERY`) folgen derselben Bedingung; die Breitengrenze `64rem` verschiebt sich mit der Browser-Standardschrift. `src/test/browser/largeDefaultFont.browser.test.ts` prüft in Chromium bei 20 px Standardschrift und 800 px Breite, dass Menübutton und Wischgeste die Schublade öffnen und schließen und sie geöffnet ganz im Bild liegt (GSPP-495).

Die mobile Schublade ist ein Push-Drawer mit Wischgesten (GSPP-493). Sie ist 85 % des Viewports breit (höchstens 22,5 rem) und schiebt App-Kopf, Hauptinhalt und Abdunklung synchron um ihre Breite nach rechts (`mobile-nav-push` in `src/index.css`); die Abdunklung ist schwarz mit 64 % Deckkraft, liegt über der verschobenen Seite samt App-Kopf und schließt beim Antippen. Öffnen und Schließen dauern `--duration-drawer` (220 ms) mit `--easing-drawer` (`cubic-bezier(0.4, 0, 0.2, 1)`). Die Shell setzt `data-mobile-nav` am Wurzelelement; geschlossen bleibt `translate` der Seite auf `none`, weil jeder andere Wert sie zum Bezugsrahmen ihrer festen Elemente machte. Die Abdunklung bleibt geschlossen eingehängt (`data-state="closed"`, ohne Deckkraft und ohne Zeigerereignisse), damit sie weich aus- und einblenden kann. `useMobileDrawerSwipe` führt beide Wischrichtungen mit dem Finger: Nach rechts über die Seite gewischt, zieht der Finger die Schublade herein; nach links über Schublade oder Abdunklung schiebt er sie hinaus. Eine Geste gehört der Schublade erst, wenn sie nach 10 px waagerecht überwiegt; senkrechte Gesten bleiben dem Scrollen, und eine Öffnen-Geste beginnt weder in festen Ebenen (Sheets, Auswahlleiste) noch in Eingabefeldern (`input`, `textarea`, `select`, `contenteditable`), in denen waagerechtes Ziehen Schreibmarke oder Textauswahl bewegt, noch in waagerecht scrollbaren Bereichen. Während des Ziehens schreibt der Hook nur `--mobile-nav-drag` und `--mobile-nav-progress` am Wurzelelement und setzt die Bewegung auf `0s`; React rendert nur an Beginn und Ende. Eine Öffnen-Geste zählt für Lage, Scroll-Sperre und `data-mobile-nav` bereits als offen, sodass die Schublade auch nach vorherigem Scrollen am oberen Bildrand erscheint. Eine Geste übernimmt die Schublade an ihrer sichtbaren Lage in dem Moment, in dem die Richtung feststeht, auch wenn sie noch gleitet. Tempo und Kurve einer Freigabe setzt nur `transitionend` der Schublade zurück; ein `transitioncancel` der unterbrochenen Bewegung ändert weder die Fingerführung noch die Freigabe eines kurzen Wurfs. Die Geste hört zusätzlich am Touch-Ziel und endet deshalb auch, wenn die Vorschau dieses Ziel aushängt (etwa den Auslöser eines Filter- oder Export-Sheets). Ändert sich die Viewport-Breite während einer Berührung, etwa beim Drehen eines Smartphones außerhalb des Desktops, endet die Geste wie bei `touchcancel`, statt mit der beim Aufsetzen gemessenen Schubladenbreite weiterzurechnen; verglichen wird die Viewport-Breite, weil die `width`-Transition der Schublade beim `resize` noch die alte Breite meldet. Eine reine Höhenänderung, etwa durch die ein- und ausfahrende Browserleiste, lässt die Geste weiterlaufen. Ein Breitenwechsel außerhalb des Desktops, etwa beim Drehen, stellt Schublade, verschobene Seite und Abdunklung sofort und gemeinsam auf die neue Lage (`useMobileDrawerResizeSnap` beendet ihre vom `resize` ausgelösten Transitionen vor dem nächsten Frame); ebenso der Wechsel vom Desktop in die Schubladenansicht, bei dem die offene Schublade die mobile Breite statt der Breite der Seitenleiste annimmt. Schublade und Seite haben damit vor dem nächsten Schließen oder Wischen ihre endgültige Lage erreicht. Eine reine Höhenänderung, etwa durch die ein- und ausfahrende Browserleiste, lässt laufendes Öffnen, Schließen und Ausgleiten weitergleiten. Außerhalb des Desktops folgt die Breite der Schublade zudem derselben Bewegung wie die Seite (`width var(--mobile-nav-motion)`); auf dem Desktop behält die Seitenleiste ihre eigene Breiten-Transition. `src/test/browser/mobileDrawerResize.browser.test.ts` prüft in Chromium mit eingeschalteter Breitenanimation, dass eine Drehung von 375 auf 667 px eine Schließen-Geste und eine Öffnen-Vorschau beendet, Schublade und Seite sofort bündig auf die neue Breite stellt, ein Schließen direkt danach in jedem Frame bündig bleibt und eine Geste direkt danach mit der neuen Breite beginnt, auch nach einem Wechsel vom Desktop in die Schubladenansicht, und dass eine reine Höhenänderung das Öffnen weitergleiten lässt. Beim Loslassen entscheidet ein Wurf schneller als 0,3 px/ms die Richtung, sonst die halbe Breite. Die Freigabe beginnt mit der Fingergeschwindigkeit und gilt bis zum Ende dieser Bewegung (`mobileDrawerGesture.ts`): Ihre Kurve `cubic-bezier(1/3, s/3, 2/3, 1 − e/3)` verläuft zeitlich linear, ihre Anfangssteigung `s` ist aus gemessenem Tempo, Reststrecke und Dauer bestimmt. Die Dauer ist anteilig zur Reststrecke höchstens 220 ms und ohne Begrenzung so gewählt, dass die Freigabe gleichmäßig bis zum Stillstand abbremst (`s = 2`), mindestens aber 90 ms; nur wenn die Kurve dafür steiler als `s = 3` beginnen müsste und über das Ziel hinausschösse, wird sie kürzer. Ab `s = 1,5` endet die Freigabe im Stillstand und wird nie schneller; zwischen 1 und 1,5 behält sie zuerst das Fingertempo und kommt mit Restgeschwindigkeit an; darunter, wenn der Finger langsamer war, als die Strecke in der Dauer verlangt, beschleunigt sie aus seinem Tempo. Stand der Finger still oder zog er vom Ziel weg, beginnt sie aus dem Stand. Die Kanten-Wischgeste von iOS Safari (Verlauf zurück) lässt sich aus der Seite nicht abfangen. `src/test/browser/mobileDrawerSwipe.browser.test.ts` prüft in Chromium Push-Geometrie und Abdunklung, die Fingerführung in beide Richtungen, Zurückgleiten, Schließen über die halbe Strecke und per Wurf, den Bewegungsverlauf der Freigabe mit Chromiums eigener Kurvenauswertung (Anfangstempo gleich Fingertempo, nie schneller werdend, ohne Überschießen), das Beenden einer Öffnen-Geste vor dem Loslassen durch eine Navigation, durch Ctrl+K bei 700 px (der Fokus bleibt im Suchfeld) und durch Escape (der Fokus bleibt, wo er war), das Öffnen an der Dokumentposition und die Ausnahmen für senkrechte Gesten, Wischen nach links, feste Ebenen und waagerecht scrollbare Bereiche. Diese Tests bauen ihre `TouchEvent`s selbst und belegen damit die Handler; `src/test/browser/mobileDrawerTouch.browser.test.ts` speist deshalb über den Browser-Command `dispatchBrowserTouch` (`browserTouchInput.ts`, CDP `Input.dispatchTouchEvent`) echte Berührungen ein und prüft die tatsächliche Scrollposition: senkrechtes Scrollen im Baum der Schublade und auf der Seite, waagerechtes Öffnen und Schließen ohne `touchcancel` und ohne Scrollen trotz senkrechten Drifts. Außerhalb des Desktops trägt die Schublade `touch-action: pan-y pinch-zoom`: Der Browser übernimmt nur senkrechtes Scrollen, Pinch-Zoom mit zwei Fingern bleibt möglich; auf dem Desktop gilt `touch-action: auto`. `mobileDrawerTouch.browser.test.ts` prüft beide Werte; ob Chromium waagerecht nichts verschiebt, bleibt ungeprüft, weil die headless Seite nichts waagerecht verschieben kann (GSPP-494).

Der von der Shell bereitgestellte `MobileNavigationContext` meldet der Katalog- und Such-Toolbar ausschließlich, ob feste Elemente der Seite zurücktreten: solange die mobile Navigation offen ist oder die Schublade noch hinausgleitet. Währenddessen bauen sie ihre mobilen Filter- und Export-Sheets einschließlich der Trigger ab, und die feste mobile Auswahlleiste (`CatalogMobileSelectionBar`) tritt zurück, sodass bei offener Navigation kein festes Element bis zum unteren Rand reicht. Damit gibt auch ein zuvor geöffnetes Sheet seine Fokus- und Scroll-Sperre frei, wenn die Navigation anschließend über den App-Kopf geöffnet wird. Der Kontext folgt dabei nicht dem Zielzustand, sondern der Bewegung: Beim Schließen bleibt er wahr, bis die Schublade hinausgeglitten ist (`sliding` aus `useMobileDrawerPlacement`), weil `main` bis dahin einen `translate`-Wert trägt und feste Elemente sich sonst kurz nach `main` statt nach dem Bildschirm richten (GSPP-494). Während eines Seitenleisten-Resizes entfällt die Bewegung der Schublade (`transition: none`), und `sliding` bleibt falsch; damit die Seite dann nicht allein hinausgleitet, setzt die Shell `data-sidebar-resizing`, und `src/index.css` schaltet die Push-Transition der Seite ab. `src/test/browser/mobileDrawerFixedElements.browser.test.ts` belegt das in Chromium mit der echten `CatalogMobileSelectionBar` und den Sheet-Triggern der echten `CatalogToolbar`: Sie bleiben während des angehaltenen Hinausgleitens verborgen und kehren erst zurück, wenn `main` wieder `translate: none` trägt, die Leiste dann am Bildschirmrand; bei einem Resize, der außerhalb des Desktops fortbesteht, steht die Seite sofort an ihrer Ruhelage. Danach erscheinen die Trigger wieder mit geschlossenem Sheet; Filter- und Auswahlzustand bleiben beim jeweiligen Composer erhalten.

### Mobile Detailseite

Unterhalb `md` (`OWN_SCROLL_AREA_QUERY`) scrollt das Dokument, nicht ein innerer Bereich. Dort ersetzt das geöffnete Detail die Liste als Seite im normalen Dokumentfluss, ohne Scroll-Sperre und ohne eigenen Scrollbereich; so scrollt das Dokument, und mobile Browser können beim Scrollen ihre Leiste einklappen, wie in der Liste. Toolbar und Liste bleiben gemountet, sind aber per `hidden` weder sichtbar noch per Tastatur oder Screenreader erreichbar; Auswahlmodus, Filter und Zeilenzustand überstehen so das Öffnen und Schließen. `ControlDetail` verzichtet mit `layout="page"` auf feste Höhe, eigenen Scrollbereich und OverlayScrollbars-Instanz. Ab `md` stehen außerhalb des Desktops Trefferliste und Inline-Detail nebeneinander (GSPP-514, GSPP-523): Beide Spalten scrollen unabhängig voneinander, das Detail in Desktop-Lesebreite (420 px), ohne Overlay, ohne Fokusfalle und ohne Scroll-Sperre; die Baum-Navigation liegt dort in der Schublade. Auf dem Desktop zeigt die Desktop-Spalte Tabelle und Detail nebeneinander.

`useControlNavigation` heftet beim Öffnen einer Kontrolle den Ausgangsbereich der Liste an: Katalogwurzel, Praktik oder Thema. `location.state.browseScope` trägt dafür `catalogKey` und `scope` (`null` für die Katalogwurzel, Gruppenkennung für Praktik oder Thema). Liste, Bereichsüberschrift und Trefferzählungen verwenden diesen Bereich auf Smartphone, Tablet und Desktop; Verweise auf Kontrollen in anderen Themen erhalten ihn. Schließen und erneutes Aktivieren der gewählten Kontrolle führen zum Ausgangsbereich. Browser-Zurück/-Vorwärts liest den Bereich des jeweiligen History-Eintrags; `useFilterParams` erhält den State beim Ersetzen von Filter- und Sortierparametern. Der Hook akzeptiert nur die Katalogwurzel oder eine vorhandene Gruppe des geladenen Katalogs. Direkte Kontrolllinks ohne gültigen State verwenden das Thema der Kontrolle als Listen- und Rückkehrbereich; die nächste Detailnavigation übernimmt diesen Bereich. Die Kontrollroute bleibt `/katalog/:catalogKey/kontrolle/:altIdentifier`; geteilte URLs tragen den Ausgangsbereich nicht.

`useDocumentDetailPage` und `useTabletDetailPanel` erfassen die erste geöffnete Kontrolle und den Ausgangsbereich unabhängig vom aktiven Layout. Querverweise und Breitenwechsel zwischen Smartphone, Tablet und Desktop erhalten diese Ausgangszeile bis zum Schließen. Der Tablet-Rückkehrfokus wartet auf eine bedienbare Liste; Fokus innerhalb eines offenen Dialogs sowie durch `hidden` oder `inert` blockierte Rückkehrziele verhindern die Rückgabe. Sobald außerhalb eines Dialogs ein bedienbares Ziel den Fokus übernimmt, endet der aufgeschobene Auftrag auch ohne weiteren React-Render. `CatalogBrowser.test.tsx` prüft Querverweise mit Breitenwechsel in beide Richtungen, verspätete Listen und getrennte Checkbox-/Zeilenaktionen; `modalDialogs.browser.test.ts` prüft die Rückkehr unter einem Filter-Sheet mit nativem `inert` und anschließender Bedienung in Chromium.

In der Tablet-Ansicht regelt `useTabletDetailPanel` (`src/hooks/useTabletDetailPanel.ts`) Fokus und Escape des Inline-Panels: Öffnen und jeder Wechsel zu einer verknüpften Kontrolle fokussieren die Detailüberschrift (`[data-control-detail-title]`, `tabIndex=-1`); Schließen über den Zurück-Button, Escape oder Browser-Zurück gibt den Fokus an die Zeile der Kontrolle zurück, mit der das Panel geöffnet wurde (`[data-control-row]`), ersatzweise an die Bereichsüberschrift. Escape schließt nur aus dem Panel (`[data-tablet-detail-panel]`) oder vom `body`, sodass Sheets und Schublade mit eigenem Escape-Handler Vorrang behalten; aus einem offenen modalen Dialog stiehlt das Panel den Fokus nicht. Liste, Toolbar und Filterkontext bleiben neben dem Panel gemountet und bedienbar. `src/test/browser/modalDialogs.browser.test.ts` prüft in Chromium das Nebeneinander von Liste und Panel ohne Dialog, den Fokuswechsel, axe ohne Verstöße am Panel, die Escape-Rückkehr zur Zeile, den Vorrang des Sheets und den Breitenwechsel zur Detailseite; `src/test/browser/dialogNavigation.browser.test.ts` prüft den freien Tab-Umlauf aus dem Panel heraus mit echtem `ControlDetail`. `src/test/browser/tabletLayout.browser.test.ts` prüft in Chromium mit der echten `AppShell` und dem Katalog aus `tabletCatalogFixture.ts`, dass Touch als Eingabemöglichkeit (`setBrowserCoarsePointer` in `browserTouchInput.ts` schaltet `any-pointer: coarse` über die Touch-Emulation) die Ansicht bestimmt: iPad mini (744 × 1133 und 1133 × 744) und iPad Pro 13" (1032 × 1376 und 1376 × 1032) zeigen Zwei-Pane, Schublade und mindestens 32 px hohe Footerlinks; ein Smartphone mit 390 px zeigt die Detailseite; ein Desktop mit Maus bei 1366 px Tabelle und persistente Navigation; ein Mausfenster mit 900 px die Tablet-Ansicht. Die Rotation zwischen den vier iPad-Profilen erhält im bestehenden Router Auswahl, Filter und Listenbereich der Katalogwurzel; der Wechsel zwischen Tablet, Smartphone und Desktop erhält die Auswahl. Eine Matrix aus zwölf Breiten und Eingaben vergleicht `DESKTOP_QUERY` und `COMPACT_QUERY` mit der Sichtbarkeit von `desktop:`-Klassen, der Farbe von `compact:`-Klassen und der Lage der Schublade.

`useDocumentDetailPage` regelt Scrollposition und Fokus. Solange die Liste sichtbar ist, merkt sich der Hook bei jedem Scroll-Ereignis die Dokumentposition. Sein Abo endet im Commit, der das Detail zeigt, also vor dem Scroll-Ereignis, mit dem der Browser die kürzere Seite nachführt. Öffnen und jeder Wechsel zu einer verknüpften Kontrolle beginnen oben und setzen den Fokus auf die Überschrift des Details (`[data-control-detail-title]`, `tabIndex=-1`). Schließen über den Zurück-Button, Escape oder Browser-Zurück läuft über dieselbe Routenänderung: Im Layout-Effekt, bevor die Liste gemalt wird, stellt der Hook die gemerkte Position wieder her und fokussiert die Zeile der Kontrolle, mit der die Seite geöffnet wurde (`[data-control-row]`), auch nach Wechseln zu verknüpften Kontrollen. Escape schließt nur, wenn kein anderer Baustein es schon behandelt hat (`defaultPrevented`) und es aus der Detailseite (`[data-control-detail-page]`) oder vom `body` kommt; Escape im mitlaufenden App-Kopf, etwa in der Suche, lässt das Detail offen. Fehlt sie, etwa nach einem Direktaufruf mit gefilterter Liste, geht der Fokus auf die Bereichsüberschrift der Toolbar. Führt das Schließen in einen anderen Listenbereich, etwa weil über den Navigations-Drawer ein anderes Thema gewählt wurde, gilt die gemerkte Position nicht: Die Liste beginnt oben, und der Fokus geht auf die Bereichsüberschrift. Maßgeblich ist der Bereich der zuletzt sichtbaren Liste (Katalog laut Route und Thema bzw. Praktik), nicht das Thema der geöffneten Kontrolle und nicht der noch geladene Katalog während eines Katalogwechsels; wer aus der Gesamtliste öffnet und schließt, kehrt also zur alten Position zurück. Steht das Rückkehrziel noch nicht im DOM, etwa während ein anderer Katalog lädt, setzt der Hook den Fokus, sobald die Liste erscheint. `CatalogBrowser` bestimmt einen gemeinsamen Anzeigezustand mit der Priorität `loading`, `error`, `notFound` (ungültige Route oder fehlender Katalog), `content`. Sowohl die Renderzweige als auch `listReady` verwenden diesen Zustand; der Inhaltsfall trägt den vorhandenen Katalog typsicher. Den Bereich merkt sich der Hook bei `listReady` im Inhaltsfall und geschlossener Detailseite (`controlId === null`) unabhängig vom Layout; die Dokumentposition erfasst er nur bei sichtbarer mobiler Liste. Die gespeicherte Dokumentposition trägt einen eigenen Bereichsschlüssel und wird nur bei Rückkehr in diesen Bereich verwendet; andernfalls beginnt das Dokument oben. Lade-, Fehler- und Nicht-gefunden-Ansichten zählen nicht als Listenherkunft. Solange das Detail als Seite offen ist, baut `CatalogToolbar` Filter- und Export-Sheet ab (`mobileSheetsSuspended`); ein offenes Sheet, etwa vor Browser-Vorwärts auf eine Kontrollroute, hielte sonst unsichtbar Scroll-Sperre, Fokusfalle und inerten Hintergrund, und die Detailseite ließe sich nicht scrollen. Wechselt die Breite bei offenem Detail auf `md` oder breiter, zeigen Inline-Panel bzw. Desktop-Spalte dieselbe Kontrolle. Die gemerkte Ausgangszeile samt Listenbereich und Dokumentposition bleibt dabei erhalten, auch wenn in der breiten Ansicht zu einer verknüpften Kontrolle gewechselt wird. Nach Rückkehr unter `md` führt das Schließen zur ursprünglichen Zeile zurück. Wird das Detail schon in der breiten Ansicht geschlossen, endet diese Rückkehrbindung; die nächste mobile Öffnung erhält einen neuen Ausgangspunkt. Der App-Kopf bleibt oben stehen (`sticky`); ein geöffneter Tooltip beginnt deshalb unter ihm (`[data-sticky-header]` in `tooltipPlacement.ts`). `html` trägt eine eigene Hintergrundfarbe (`src/index.css`); ohne sie zeigt Safari 26 unter seiner Liquid-Glass-Leiste eine undurchsichtige graue Fläche statt des Seiteninhalts. `html` (`src/index.css`) und `body` (`index.html`) tragen beide die Footerfläche `--color-surface-base`: Safari färbt die Fläche unter der Leiste am Dokumentende nach dem Hintergrund von `body`, und ein abweichender Ton erschiene dort als grauer Streifen unter dem Footer. Die AppShell deckt `body` mit ihrem eigenen Hintergrund (`bg-slate-100`) vollständig ab. Ebenso füllt Safari seine Leiste mit einer undurchsichtigen Fläche, solange ein festes oder sticky Element bis zum unteren Bildschirmrand reicht, unabhängig von dessen Hintergrundfarbe. Navigations-Drawer und seine Abdunklung sind deshalb weder fest noch sticky (siehe „Mobile Navigation“). Filter- und Export-Sheet behalten ihren festen Hintergrund, weil dort das Sheet selbst den unteren Rand bedeckt; ihre Abdunklung liegt auf einem absolut positionierten Kind (`BackdropTint`).

### Rendering der Desktop-Tabelle

`ControlTable` rendert gefenstert (`useRowWindow`): Im DOM stehen nur die sichtbaren Zeilen plus bis zu zehn Zeilen Überhang je Richtung, am Listenanfang und -ende entsprechend weniger. `aria-hidden`-Platzhalterzeilen ohne `tabindex` vor und nach dem Fenster sowie, wenn die Tab-Stopp-Zeile außerhalb des Fensters liegt, zwischen ihr und dem Fenster halten Gesamthöhe und Scrollposition wie bei der vollständigen Liste; es sind daher null bis drei. Die Zeilenhöhe ist durch `line-clamp-1` und feste Innenabstände einheitlich und wird als Abstand aufeinanderfolgender Zeilen am DOM gemessen, weil `border-collapse` die erste Zeile nach einem Platzhalter um einen halben Rand verkürzt. Die Tabelle nutzt `table-layout: fixed` mit einer `<colgroup>`, damit die Spaltenbreiten nicht von den gerade gerenderten Zeilen abhängen. `src/test/browser/controlTableWindow.browser.test.ts` prüft das in Chromium mit echter Tabellengeometrie, geladenen Schriften und dem Stylesheet der Scrollleisten, auf dem Desktop und unterhalb von `sm`, jeweils ohne und mit Auswahlspalte sowie mit einer per Tastatur auf die letzte Zeile gesetzten Tab-Stopp-Zeile außerhalb des Fensters: An mehreren Scrollpositionen bis zum Listenende steht jede gerenderte Zeile dort, wo sie in der vollständigen Liste stünde, der sichtbare Bereich unter der Kopfzeile ist lückenlos gefüllt, und die Gesamthöhe entspricht der vollständigen Liste.

* Barrierefreiheit: `aria-rowcount` trägt die volle Ergebnismenge plus Kopfzeile, jede Datenzeile ihr `aria-rowindex` in der vollständigen Liste.
* Tastatur: `ArrowUp`/`ArrowDown`/`Home`/`End` fokussieren eine gerenderte Zielzeile sofort; eine noch nicht gerenderte wird zur Tab-Stopp-Zeile, vom Fenster gerendert und nach dem Commit fokussiert. Die Tab-Stopp-Zeile ist an die Control-ID gebunden, wandert also bei Umsortierung mit, und bleibt gerendert, wenn der Nutzer sie wegscrollt, sodass Fokus und Roving Tabindex erhalten bleiben.
* „Alle auswählen" und Zählungen wirken auf die vollständige Ergebnismenge, nicht auf die gerenderten Zeilen.
* Die Browser-Seitensuche findet nur gerenderte Zeilen; für die Suche im Katalog ist die App-Suche vorgesehen.
* Der Lesecursor eines Screenreaders (Browse-Modus) erreicht ebenfalls nur gerenderte Zeilen. Der vorgesehene Leseweg durch die gesamte Ergebnismenge ist die Grid-Navigation per Pfeiltasten, `Home` und `End`, die das Fenster mitführt; `aria-rowcount` und `aria-rowindex` nennen dabei die Position in der vollständigen Liste.

Die mobile Katalogliste (`CatalogMobileList`) nutzt `useRowWindow` mit zehn Zeilen Überhang je Richtung und höchstens einer zusätzlich angehefteten Fokuszeile. `data-row-index` bezeichnet die Position in der vollständigen gefilterten Liste; `aria-hidden`-Höhenplatzhalter erhalten die Gesamthöhe. Ab `md` misst der Hook `scrollTop` und `clientHeight` der Liste, darunter den negativen oberen Listenrand relativ zum Viewport und `innerHeight` bei Dokument-Scroll- und Resize-Ereignissen. Eine verborgene Ursprungsliste behält ihr Fenster für die Detail-Rückkehr. Die Zeilenhöhe wird am DOM gemessen; die Badge-Zeile reserviert mit `min-h-5.5` auch bei fehlenden Werten Platz. Sie hält Badges ohne Umbruch in einer bei Platzmangel horizontal scrollbaren Zeile. Tab und Umschalt+Tab rendern fehlende Nachbarzeilen vor dem Fokuswechsel; die Reihenfolge folgt der vollständigen gefilterten Liste. `useTabletDetailPanel` delegiert ein fehlendes Rückkehrziel über `onRestoreRowFocus` an `CatalogMobileList.focusControl`, das die Zeile rendert und fokussiert. Gefensterte Zeilen setzen `content-visibility: visible`, damit auch die angeheftete Zeile ihre tatsächliche Höhe behält. Die mobile Suchtrefferliste verwendet weiterhin `content-visibility: auto` auf `.catalog-mobile-reference-row`. Auswahlzähler und CSV-Export erhalten die vollständigen Kontrollmengen. Die Browser-Seitensuche und der Screenreader-Lesecursor erreichen nur gerenderte Treffer; die App-Suche erschließt den vollständigen Katalog. `src/test/browser/catalogMobileWindow.browser.test.ts` prüft Dokument- und Listenscroll mit 1.000 Anforderungen, unterschiedlichen optionalen Badges, Fokus auf Button und Checkbox, Auswahlmodus, Tab-Reihenfolge nach Wegscrollen, 32-px-Standardschrift und Detail-Rückkehr nach einer anderen fokussierten Tablet-Zeile. Die statischen Katalogeinstiege laden die vier Inter-Latin-Schnitte per `preload` vor. Der Preload für Inter 600 zieht die Schriftanforderung für die Tabelle vor den ersten Render und reduziert das Risiko eines zweiten Layouts der Zeilen.

Die Textfarben in `src/index.css` sind nach ihrer Rolle getrennt: `--color-text-muted` bleibt auch für kleine Kennungen, Filterzählungen, Metadaten und Platzhalter auf weißen, dezenten und ausgewählten Flächen lesbar. Integritäts- und Kopierstatus verwenden `--color-success-text` beziehungsweise `--color-warning-text`; die helleren Statusfarben bleiben für Glyphen verfügbar. Inhaltslinks verwenden die gemeinsame Klasse `catalog-link-color` mit Blau für normale und Hover-Zustände sowie Violett für besuchte Ziele. Links mitten in einem Satz oder einer Textzeile (Startseite, Datenschutz, Impressum, Lizenzen, beide 404-Ansichten) verwenden stattdessen `catalog-prose-link`: dieselben Farben plus eine dauerhafte Unterstreichung in halber Linkfarbe, die bei Hover voll deckt. So bleibt der Link auch ohne Farbwahrnehmung erkennbar (WCAG 1.4.1); `src/test/browser/proseLinks.browser.test.ts` prüft das mit der axe-Regel `link-in-text-block` und am errechneten `text-decoration-line` in Ruhe, bei Hover und im Fokus. Die mobilen Aufwandsziffern tragen eine Indigo-Rampe. `src/test/browser/textContrast.browser.test.ts` prüft die berechneten Chromium-Farben auf mindestens 4,5:1 für Normaltext, einschließlich beider Footer-Verifikationszustände und der tatsächlichen Datenschutz-/Lizenzflächen.

Alle eigenen Scrollbereiche tragen überlagernde Scrollleisten aus OverlayScrollbars über `useOverlayScrollbars`: im Ruhezustand unsichtbar und ohne Breitenbedarf, beim Scrollen eingeblendet, danach wieder ausgeblendet. Der Hook macht das bestehende Scroll-Element selbst zum Viewport, statt es in erzeugte Elemente zu verpacken. So misst `useRowWindow` `scrollTop` und `clientHeight` am Scroll-Element selbst, und der Tooltip begrenzt sich auf `[data-control-detail-scroll]`. Bereiche, die erst ab `md` selbst scrollen (Seiteninhalt, mobile Trefferlisten), erhalten die Instanz nur ab dieser Breite; darunter scrollt das Dokument mit den nativen Leisten des Geräts. Der Baum der Seitenleiste erhält seine Instanz, sobald er zum ersten Mal sichtbar ist: auf dem Desktop beim ersten Render, sonst beim ersten Öffnen der Schublade; danach behält er sie. Bis dahin liegt er in der geschlossenen Schublade, und `AppShell` erzeugt für ihn keine Instanz. Das Theme `.os-theme-gspp` in `src/index.css` setzt das Aussehen aus den Tokens `--color-surface-scrollbar` und `--color-surface-scrollbar-hover`.

`HeaderBar` behandelt `Ctrl+K` und `⌘K` außerhalb textueller Eingaben, Textareas, Selects und editierbarer Inhalte; im Header-Suchfeld unterbindet es die Browseraktion ebenfalls. `dismissModalDialogs()` in `src/hooks/useModalDialog.ts` ruft die registrierten Schließcallbacks aller offenen Ebenen von oben nach unten auf. Filter- und Export-Sheet registrieren `close`. Der Modal-Cleanup baut Isolation und Fokus-Rückkehr ab; `useScrollLock` gibt die zugehörigen Sperren frei. Ab `sm` gibt `onUncover` die Navigationsschublade frei. Liegt das Header-Suchfeld noch unter `inert`, beobachtet `HeaderBar` die `inert`-Attribute seiner Vorfahren mit einem `MutationObserver` und fokussiert das sichtbare Feld nach der Freigabe. Der Observer endet nach der Freigabe, bei einem weiteren Suchbefehl oder beim Unmount. Unter `sm` navigiert der Suchbefehl mit `FOCUS_SEARCH_STATE` auf `/suche`; `SearchPage` fokussiert dort die Eingabe. Auf der Suchseite bleiben Anfrage und Verlaufseintrag erhalten. `src/test/browser/modalDialogs.browser.test.ts` prüft beide Kürzel in Chromium mit nativem `inert` für beide Dialogtypen, das Sheet über dem Tablet-Panel und die beiden Sheets unter `sm`.

`useScrollLock` sperrt über `overflow: hidden` auf `html`. `html` trägt `overflow-x: hidden` (`src/index.css`); mit der Sperre am selben Element bleibt das Dokument der Scrollbereich, an dem der `sticky` App-Kopf steht, und `body` erhält keinen eigenen Scrollbereich. Der Hook zählt aktive Sperren mit: Die erste merkt sich den vorherigen Inline-Wert von `html.style.overflow`, erst das Ende der letzten stellt ihn exakt wieder her. Überlappende Sperren, etwa beide Sheets oder ein Sheet und die mobile Navigationsschublade, dürfen so in beliebiger Reihenfolge enden.

Filter-Sheet und Export-Sheet verwenden `src/components/BottomSheet.tsx` für modale Dialoge nach dem WAI-ARIA-Muster „Dialog (Modal)“: `<dialog open>` mit `aria-modal="true"` und `aria-labelledby` auf ihre sichtbare Überschrift. Geöffnet wird über das Attribut `open`; Escape und Abdunklung regelt `BottomSheet`, die Isolation übernimmt `useModalDialog`. `ModalPortal` hängt Abdunklung und Dialog gemeinsam als eigene Ebene direkt unter `body`, neben `#root`. `useModalDialog` setzt beim Öffnen den Fokus auf die erste Aktion des Dialogs, hält Tab und Shift+Tab darin und setzt alle anderen Kinder von `body`, also die App samt App-Kopf, Hauptinhalt und Fuß, per `inert` außer Reichweite von Tastatur und Screenreader. Hinge der Dialog unter `#root`, würde er mit dem Hintergrund inert. Offene Dialoge bilden einen Stapel: Nur die oberste Ebene bleibt bedienbar, tiefere Ebenen sind ebenfalls inert, und überlappende Dialoge dürfen in beliebiger Reihenfolge enden. Ein `inert`, das die Isolation nicht selbst gesetzt hat, bleibt stehen. Jede Ebene merkt sich beim Öffnen ihr Rückkehrziel. Schließt eine Ebene unter einer anderen, etwa wenn Escape beide Sheets in einem Commit schließt, erbt die obere Ebene das Rückkehrziel der unteren, falls ihr eigenes in der schließenden Ebene lag; so erhält am Ende der Sheet-Auslöser den Fokus. Beim Schließen der obersten Ebene endet die Isolation, bevor der Fokus zurückgeht, weil ein Element in einem inerten Teilbaum keinen Fokus annimmt. Zurückgegeben wird nur ein verlorener Fokus, der im Dialog oder auf `body` liegt; hat die nachfolgende Ansicht ihn schon gesetzt, bleibt er dort. `useModalDialog` läuft als Layout-Effekt, damit die Isolation bereits in der Mutationsphase endet, vor den Layout-Effekten der nachfolgenden Ansicht: Schließt ein Sheet beim Wechsel zur Detailseite, fokussiert `useDocumentDetailPage` die Überschrift der Detailseite, statt dass der Fokus an `body` verloren geht. Unmount, Navigation und Breakpointwechsel bauen die Dialoge über ihre bestehenden Mount-Gates ab (`isDesktop`, `mobileSheetsSuspended`, `MobileNavigationContext`); der Cleanup gibt dabei Isolation, Fokusfalle und Scroll-Sperre frei. Filter- und Export-Sheet sind unten verankert und höchstens `80dvh` hoch; bei Fensterhöhen bis `20rem` beträgt die Grenze `100dvh`, damit unter dem festen Kopf und dem Bottom-Inset eine vollständige Aktionszeile erreichbar bleibt. Die gemeinsame Klasse `mobile-sheet` in `src/index.css` setzt die oberen Radien auf `--radius-lg`, den Schatten auf `--shadow-overlay` und das untere Padding einmal auf `env(safe-area-inset-bottom, 0px)`. Die Scrollbereiche enden oberhalb dieses Abstands; der adaptive Filterkopf misst die entsprechend reduzierte Inhaltshöhe. Wechselt der adaptive Filterkopf (`useAdaptiveFilterHeader`) zwischen mitscrollender und fester Trefferzeile, überträgt er die Scrollposition vom alten auf den neuen Scrollbereich, sodass dieselbe Filterzeile oben steht. Die Position liest `onScroll` an beiden Scrollbereichen nur bei unveränderter Bereichshöhe, damit eine Begrenzung von `scrollTop` durch die Größenänderung selbst nicht als Position gilt. `src/test/browser/modalDialogs.browser.test.ts` prüft das an einer gescrollten Liste bei 700 × 800 → 250 → 800 px und nahe dem Scrollende der Liste bei 800 px. Ihre Schließaktion („Schließen“, im Filter-Sheet mit Trefferzahl, `data-dialog-close`) steht im Kopf neben der Überschrift, sodass sie auch bei wenig Höhe und großer Standardschrift sichtbar bleibt; die Filterliste und die Exportaktionen darunter scrollen mit überlagernden Scrollleisten (`useOverlayScrollbars`). Den ersten Fokus erhält die erste Aktion des Dialogs, nicht seine Schließaktion. Als Ziele für den ersten Fokus und die Enden des Tab-Umlaufs zählt `useModalDialog` nur bedienbare Elemente: keine in `[hidden]` oder `[inert]`, etwa die Links einer geschlossenen Legende, keine nativ deaktivierten (`:disabled`, auch über ein deaktiviertes `fieldset`) und, wo der Browser `checkVisibility` kennt, keine per CSS verborgenen. `src/test/browser/dialogNavigation.browser.test.ts` prüft den freien Tab-Umlauf am Tablet-Inline-Panel mit echtem `ControlDetail` und geschlossener Legende. `src/test/browser/modalDialogs.browser.test.ts` prüft in Chromium Rolle, Namen, Lage, inerten Hintergrund, Tab-Umlauf, Escape und Fokus-Rückkehr beider Dialoge, den Breitenwechsel unter `md`, das Schließen nur des Sheets über dem Tablet-Panel, beide Sheets bei 250 px Fensterhöhe mit 16 und 32 px Standardschrift sowie axe ohne Verstöße bei geöffnetem Dialog.

`src/features/catalog/selectionExport.ts` bündelt den Auswahlexport (`exportSelectedControls`, Filterung von `allControls` nach `checkedIds`, `SELECTION_CSV_FILENAME`) und den Gesamtkatalogexport (`exportFullCatalog`, `FULL_CATALOG_CSV_FILENAME`). Desktop-Menü, mobiles Export-Sheet und mobile Auswahlleiste verwenden den gemeinsamen Auswahlpfad; die beiden Menüs verwenden auch den gemeinsamen Gesamtkatalogpfad.

CSV-Serialisierung und Browserauslösung sind getrennte Grenzen: `features/export/csvExport.ts` erzeugt Inhalt und `Blob`; `adapters/browserDownload.ts` erstellt den temporären Link und widerruft Link und Object-URL auch bei Fehlern in `finally`.

Der Export ist semikolongetrennt und deckt drei Quellen ab: die gefilterte Tabelle, die Suchtreffer und eine manuelle Auswahl. Die Spalte `control_alt_identifier` ist innerhalb des aktuellen Katalogs eindeutig, aber nicht garantiert über BSI-Versionen hinweg stabil.

ESLint sichert diese Architektur statisch ab: `CatalogBrowser` darf weder den CSV-Exporter noch den Beziehungsgraphen importieren. In App-, Komponenten- und Feature-Code (`src/features/**/*.{ts,tsx}`, `src/app/**/*.{ts,tsx}`, `src/components/**/*.{ts,tsx}`) ist direkter `document.body`-Zugriff ein Fehler, imperative Event-Listener werden dort als Warnungen ausgewiesen. Dateien unter `src/**/*.{ts,tsx}` mit mehr als 300 physischen Zeilen werden ebenfalls als Warnungen ausgewiesen. `useGlobalEventListener` bündelt globale Window- und Document-Listener und garantiert symmetrischen Abbau beim Deaktivieren oder Unmount.

Für `src/**/*.{ts,tsx}` läuft ESLint zusätzlich mit Typinformation (typescript-eslint Project Service über die Referenzen in `tsconfig.json`) und erzwingt drei Regeln als Fehler: `await-thenable` verbietet ein `await` auf synchrone Werte, weil es einen veralteten Async-Vertrag vortäuscht, und `no-floating-promises` verlangt, dass ein Promise im Produktionscode abgewartet, abgefangen oder mit `void` ausdrücklich als Fire-and-forget markiert wird. `no-deprecated` verbietet als abgekündigt markierte APIs und Typen im Produktionscode und in Tests. Die `.mjs`-Dateien unter `src/` liegen außerhalb dieses Gates. In Tests (`src/**/*.test.{ts,tsx}`) ist nur `no-floating-promises` abgeschaltet: Dort meldet die Regel vor allem synchrone `act()`-Aufrufe, und unbehandelte Rejections lassen den Vitest-Lauf ohnehin fehlschlagen.

## Control-Detail-Grenzen

`src/features/catalog/ControlDetail.tsx` ist der Composer der Kontrollansicht und der einzige `useCatalog`-Aufrufer dieses Teilbaums. Er bestimmt den Scope `${catalogKey}:${control.id}`, löst Vokabulare memoisiert auf und komponiert Kopf, Anforderung (mit den Kriterien-Badges als erster Zeile), Umsetzungshinweise, „Schutzziele und Gefährdungen“, „Einordnung“, Zusammenhänge und Fußzeile in dieser Reihenfolge. Alle Blöcke sind gleich aufgebaut: Die Blocküberschrift bildet eine schmale Leiste, der Inhalt liegt auf Weiß, zwischen den Blöcken und vor der Fußzeile stehen 20 px. Leere Bereiche entfallen. Beschriftete Unterabschnitte eines Blocks trennt eine dekorative 1-px-Linie in der Rahmenfarbe mit je 12 px Abstand (`subSectionStackClass`); sie hängt am Geschwister-Selektor und erscheint deshalb nur zwischen tatsächlich gerenderten Abschnitten. Router-gebundene `VocabularyEntryCard`-Ausgabe bleibt an dieser Grenze: Die Sektionen erhalten einen stabilen Render-Callback und sind dadurch ohne Router oder Katalogprovider isoliert testbar.

Im Layout `tablet-panel` misst `ControlDetail` die Kopfzeile und den verfügbaren Detailbereich mit `ResizeObserver`. Bleiben nach der Kopfzeile weniger als `MIN_TABLET_DETAIL_SCROLL_HEIGHT` (32 px), erhält das gesamte Detail einschließlich Kopf den Scrollbereich `data-control-detail-scroll`; ab 32 px scrollt nur der Detailinhalt und die Kopfzeile bleibt fixiert. Beim Wechsel zwischen diesen Scrollbereichen übernimmt der neue Bereich den bisherigen `scrollTop`-Wert. Den Kopierfehler-Fallback scrollt `ControlDetail` nur beim Erscheinen in den aktiven Scrollbereich; ein späterer Wechsel des Scrollbereichs behält den übernommenen `scrollTop`-Wert. `CatalogBrowser` begrenzt das Tablet-Panel mit `overflow-hidden`; der aktive Detail-Scrollbereich bleibt innerhalb dieser Grenze. Das Layout `panel` scrollt den Detailinhalt unter einer fixierten Kopfzeile, und das Layout `page` nutzt den Dokument-Scroll.

`segmentStatement()` in `src/domain/statementSegments.ts` zerlegt den rohen Anforderungstext und die `ParamMeta`-Werte ohne React in Satzteile. Praktik, Modalverb, Handlungswort, Ergebnis und Präzisierung werden nur als eigenständige Wörter verankert, damit etwa das Ergebnis „Risiko“ nicht in „Risikoanalyse“ landet; die Praktik zählt nur am Satzanfang. BSI-Auswahlklammern entfernt sie in derselben Reihenfolge wie `resolveParams`: erst Parameter einsetzen, dann Klammern entfernen. So verschwindet auch eine Klammer, die einen Platzhalter umschließt, und die aneinandergereihten Segmente ergeben genau `Control.statement`. Die Darstellung setzt Begriffstrigger direkt an gefundenen Satzteilen; fehlende Ergebnis-, Präzisierungs- und Handlungswort-Anker erscheinen mit Beschriftung unter dem Satz. Als gefunden zählt nur eine Fundstelle, die die Segmente vollständig tragen: Jedes berührte Stück ist ein Textstück oder, bei Ergebnis und Präzisierung, ein Parameterwert ganz im Satzteil, und keine Grenze zwischen Text und Parameterwert teilt ein Wort. Ein gesetzter leerer Wert erzeugt keine solche Grenze; der Text davor und danach bleibt ein Stück. Eine Fundstelle im eingesetzten Wert eines Parameters, eine, die einen Wert nur anschneidet, und eine, in der ein Wert ein Wort teilt (`Risi` + Wert `ko`), wird übersprungen; gibt es keine weitere im Text, gilt der Satzteil als fehlend. Verdeckt ein früherer Satzteil einen Anker, etwa ein Handlungswort im Ergebnis, sucht der Anker hinter diesem Satzteil weiter und fehlt erst ohne weitere erreichbare Fundstelle. So bleibt etwa ein Handlungswort, das nur als Parameterwert vorkommt, über seine Restzeile erklärbar, und kein Auslöser trägt nur einen Wortteil. Dokumentation steht dort unabhängig davon. Ein Parameter ohne gesetzten Wert bleibt als aufgelöster Label-Fallback lesbar und erhält eine antippbare Erklärung. Fehlt auch das Label, bleibt er ein leeres Segment; die Darstellung zeigt dann „…“ mit dem zugänglichen Namen „Festzulegender Wert“ und derselben Erklärung, statt einer Lücke oder eines unsichtbaren Fokusziels. Ein gesetzter leerer Wert erzeugt kein Fokusziel. `Control.statement` bleibt der aufgelöste Text für Suche und Export. Der gemeinsame `Tooltip`-Baustein steuert Hover- und Antipp-Erklärungen, während `useActiveVocabulary` die geöffnete Vokabularkarte begrenzt. Ergebnis und Präzisierung ohne eigenen Vokabeleintrag sind je ein Tastatur-Fokusziel, auch wenn Platzhalter sie unterbrechen; die Platzhalter darin bleiben eigene Fokusziele. Mit Vokabeleintrag wird jedes Textstück des Satzteils ein eigener Begriffs-Trigger; besteht der Satzteil nur aus gesetzten Parameterwerten, tragen diese den Trigger, damit die Erklärung erreichbar bleibt. Die Karten-Container aller aufgelösten Begriffe stehen auch geschlossen (`hidden`) im DOM, sodass `aria-controls` der Trigger immer auflöst. Die Satzteil-Beschriftung erscheint bei Hover und Tastaturfokus, nicht nach Antippen; Antippen eines Platzhalters darin zählt nicht als Antippen des Satzteils. Der Tooltip-Text bleibt versteckt im DOM, damit `aria-describedby` schon beim Fokus auflöst, und Esc schließt nur den Tooltip, nicht das umgebende mobile Detail. Seine ID bildet jeder Tooltip aus einem lesbaren Präfix und einer eigenen Kennung (`useId`): Die Stücke eines Satzteils mit Vokabeleintrag steuern dieselbe Vokabelkarte, beschreiben aber je ihren eigenen Tooltip. Ein geöffneter Tooltip hält sich im sichtbaren Teil des Detail-Panels unterhalb des mitlaufenden App-Kopfs (`tooltipPlacement.ts`) und misst seine Lage bei jedem Scrollen außerhalb seiner selbst und jeder Größenänderung von Fenster und Panel neu. Das Panel ändert seine Breite auch ohne das Fenster, beim Ziehen am Rand; das Ziehen nimmt den Fokus nicht, ein per Tastatur geöffneter Tooltip bleibt also offen. In `Tooltip.tsx` schließt `mouseleave` in den Modi `hover` und `hover-toggle` nur, wenn der Fokus außerhalb des Tooltip-Bereichs liegt; Blur und Escape schließen weiterhin. `src/test/browser/tooltipPanelResize.browser.test.ts` prüft in Chromium, dass er nach dem Verengen innerhalb der verengten Panelkante steht, auch beim Ziehen mit echter Maus am Handle des Katalog-Browsers: Der Fokus bleibt am Auslöser, und der Tooltip bleibt offen. Reicht der Platz unter seinem Auslöser nicht, klappt er über ihn, statt ihn zu verdecken; scrollt der Auslöser ganz hinaus, bleibt er an ihm. Passt er auf keine Seite ganz, nimmt er die Seite mit mehr Platz und scrollt in deren Höhe, damit der Auslöser antippbar bleibt; nur wenn der Auslöser selbst den sichtbaren Bereich ausfüllt, wird der Tooltip über ihn geklemmt. Den Scrollstand seines Inhalts setzt jede Nachmessung danach wieder. Dieselbe Chromium-Datei prüft das in einem niedrigen Panel, auch dass Scrollen im Tooltip keine Nachmessung auslöst.

| Baustein | Verantwortung |
|----------|----------------|
| `useActiveVocabulary` | Hält höchstens eine Vokabularkarte offen und setzt den Zustand bei Katalog- oder Control-Wechsel synchron zurück. |
| `useGuidanceOverflow` | Besitzt Expansion, Overflow-Messung, `ResizeObserver`, Window-Fallback und symmetrisches Listener-/Observer-Cleanup. |
| `ControlClassification` | Rendert die Kriterien-Badges für Modalverb, Sicherheitsniveau und Aufwand im Block „Anforderung“ und liefert Einträge für die dort von `ControlDetailSection` gerenderte Legende. |
| `ControlTaxonomy` | Rendert je eine beschriftete Gruppe ohne Rahmen oder Symbol: „Zielobjekte“ im Block „Anforderung“, weil das BSI sie im `statement`-Part ablegt, und „Tags“ im Block „Einordnung“, weil sie an der Anforderung selbst hängen; dazu die WLAN-Taxonomie in „Einordnung“ als Tabelle (Stufe links, Wert rechts); die Namensraum-Adresse erscheint nur, wenn sie kein Platzhalter ist (`isPlaceholderNamespace`). |
| `ControlSecurityContext` | Rendert Schutzziele und elementare Gefährdungen im Block „Schutzziele und Gefährdungen“; der Gefährdungsname öffnet eine Karte mit Kennung. |
| `ControlSecurityTargets` | Rendert die vier Schutzziele mit Relevanz-Skala: ab 18.5rem Inhaltsbreite in zwei Spaltenpaaren, darunter in einer Spalte. Das 2×2-Raster braucht mit geladenen App-Schriften 18,16rem; `src/test/browser/controlSecurityTargets.browser.test.ts` prüft beide Anordnungen unmittelbar am Umschaltpunkt, bei 288, 361 und 370 px sowie mit 20 px Grundschrift. Die Relevanz ist reine Anzeige ohne eigene Karte; Schutzziel und Wert ordnet die Gruppe für Screenreader zu, erklärt wird die Skala in der Legende, deren Einträge dieselbe Punkte-Skala verwenden. |
| `ControlStatement` | Rendert den segmentierten Anforderungssatz mit Begriffstriggern und Platzhalter-Erklärungen. |
| `ControlStatementDetails` | Rendert nicht im Satz gefundene Angaben und die Dokumentation als Zeilen mit Beschriftung darüber. |
| `ControlGuidance` | Rendert die bei Bedarf aufklappbare Guidance; Messung und State liegen im Hook. |
| `ControlDependencies` | Rendert aufgelöste interne Control-Beziehungen unter „Verknüpft" mit lesbaren Relationsnamen und Herkunftslegende. Ausgehende Links stehen je Relationsart in einer Gruppe, deren Beschriftung einmal sichtbar über der Liste steht und die Gruppe zugleich benennt. Unter einem Link steht nur ein eigener Hinweis zur Gegenrichtung, „Verweist auf diese Kontrolle · <Relationsart>“, mehrere Relationsarten kommagetrennt; rein eingehende Kontrollen erscheinen einmal mit allen ihren Relationsarten. Der Hinweis ist zugleich die Beschreibung (`aria-describedby`) des Links. |
| `ControlListLink` | Link-Zeile für Erweiterungen und Verknüpfungen: Kennung in einer gemeinsamen Monospace-Spalte, deren Breite `ControlDetail` für den ganzen Block „Zusammenhänge“ an der längsten sichtbaren Kennung bemisst (`controlIdColumnStyle`, in `ch`), Titel und Zusatztexte (`ControlListNote`) bündig daneben. |
| `ControlSources` | Rendert aufgelöste `back-matter`-, externe und nicht auflösbare Verweise unter „Quellen" als Liste mit Punkten; alle Zeilen einer Quelle stehen bündig. |
| `ControlHierarchy` | Rendert Erweiterungen unter „Zusammenhänge"; der aufgelöste Parent steht als „Teil von" in `panel` und `page` im Kopf, in `tablet-panel` am Anfang des Detail-Scrollbereichs. |
| `ControlMetadata` | Rendert UUID, OSCAL-`class` und den Parent-ID-Fallback in der Fußzeile ohne Überschrift, als Begriffspaare aus Beschriftung und Wert. |

Die Sektionsmodule erhalten ausschließlich benötigte Controls, aufgelöste Vokabularwerte und Callbacks. Sie verwenden weder Katalog-, Router- noch Filterkontext.

## Suchseiten-Grenzen

`src/features/search/SearchPage.tsx` ist der Composer der Volltextsuche (`/suche?q=…`). Er bindet `useSearch`, die 50er-Pagination und dieselben Desktop-/Mobile-Präsentationskomponenten wie der Katalog-Browser ein, hält dafür aber eine eigene, unabhängige Auswahl- und Export-Grenze. Die Ergebnislisten folgen derselben Breakpoint-Mount-Strategie wie der Katalog-Browser: genau eine gemountete Liste je Breakpoint.

| Baustein | Verantwortung |
|----------|----------------|
| `SearchSelectionProvider` | Liegt in `AppShell` oberhalb der Seitenrouten und hält genau eine Suchauswahl samt `mobileSelectMode` im React-Arbeitsspeicher. `useControlSelection` grenzt sie mit einem aus Katalogschlüssel und Anfrage gebildeten Scope von der Katalogbrowser-Auswahl ab. Detailwechsel und Rückkehr zur gleichen Suche erhalten beide Zustände auf Desktop und Mobile. Anfrage- und Katalogwechsel verwerfen den Zustand synchron, auch bei einem Katalogwechsel außerhalb der Suchseite; Rückkehr zu einem verworfenen Scope beginnt leer. Ein neuer App-Mount beginnt leer. |
| `resultsUiState` | Führt `sort` und `visibleResultCount` gemeinsam query-gebunden; ein Query-Wechsel setzt sie synchron zurück. Beide Zustände liegen lokal in `SearchPage`. |
| `SearchResultsToolbar` | Zähler-Chip (`CatalogSelectionChip`), Auswahl-Schalter (`CatalogMobileSelectToggle`) sowie die wiederverwendeten Export-Komponenten, beide über die Prop `isDesktop` bedingt gemountet; Chip-Regel, Auswahl-Schalter und CSV-Auslöser sind dieselben wie im Katalog. Kein Filter-Zugang. |
| `ControlTable`s `selectableControls` | Optionale Prop, die ausschließlich die Header-Aktion „Alle auswählen" bestimmt; Standard bleibt `controls`. `SearchPage` übergibt die gerenderte Seite als `controls`, aber alle sortierten Query-Treffer als `selectableControls`. |
| `CatalogMobileSelectionBar` | Wiederverwendet; `SearchPage` rendert sie selbst im mobilen Auswahlmodus und beendet Modus und Auswahl nach mobilem Auswahl-Export oder „Fertig". Der Desktop-Auswahl-Export erhält die Markierungen; der Zähler-Chip leert sie über „Auswahl aufheben“. |

Export-Dateinamen sind fest: Query-Treffer heißen `grundschutz-suchergebnisse.csv` (Desktop in aktueller Tabellensortierung, Mobile in Suchrelevanzreihenfolge), Auswahl heißt `grundschutz-auswahl.csv`, der Gesamtkatalogexport heißt `grundschutz-gesamtkatalog.csv`. Der Suchbegriff liegt im URL-Parameter `q` und im flüchtigen Such-Scope; er fließt weder in Dateiname noch Log oder Browserspeicher ein. Markierte IDs und Auswahlmodus liegen ausschließlich im React-Arbeitsspeicher und gelangen weder in URL oder History-State noch in Browserspeicher oder Netzwerk.

### Suchindex-Cache

`useSearch` baut je Katalog fünf FlexSearch-Indizes (`controlIds`, `titles`, `links`, `metadata`, `content`) aus den normalisierten Suchdokumenten. Der Aufbau ist im Production-Build teuer genug, um das Frame-Budget zu sprengen und einen Long Task auszulösen.

Damit die Indizes einen Unmount der `SearchPage` überdauern und für unveränderte Eingaben nicht neu entstehen, hält `useSearch` einen **kataloggescopten, begrenzten LRU-Cache** (`MAX_SEARCH_CACHE_ENTRIES = 3`):

* Schlüssel: stabiler `catalogKey` plus Objektidentität von `controls`, `practices` und `vocabularyRegistry`. Die Frischeprüfung (`isFreshCacheEntry`) vergleicht diese drei Referenzen, nicht die Array-Länge.
* Begrenzung: LRU mit fester Obergrenze (3 = Anzahl `supported`-Kataloge). Überschreitet der Cache die Grenze, wird der älteste Eintrag verworfen. Die Einfügereihenfolge wird beim Rebuild via `delete`+`set` aufgefrischt.
* `SearchPage` übergibt `catalog?.catalogKey` explizit an `useSearch`. Leere Controls oder fehlender `catalogKey` (transienter Ladezustand) legen keinen Cache-Eintrag an und belegen kein LRU-Budget.
* Mutationen des Modul-Caches laufen ausschließlich in einem `useEffect` (Commit-Phase), nicht in `useMemo`/Render.

Der Cache liegt als Modul-eigenes `Map<string, SearchCacheEntry>` in `src/features/search/useSearch.ts` (`clearSearchCache`, `getSearchCacheSize`, `getSearchCacheKeys`, `getSearchCacheEntry` für Tests) und ist strikt UI-seitig — kein zusätzlicher Speicher im `CatalogContext` und kein Persistenz- oder Netzwerkzugriff.

`createSearchDocuments` berechnet normalisierte Metadaten- und Inhaltstoken einmalig beim Aufbau des Katalog-Sucheintrags. Die Präfixsuche in `rankSearchResults` vergleicht die normalisierte Anfrage mit diesen Token; die Rohtexte bleiben für die FlexSearch-Indizes erhalten.

Die Bewertung einer Anfrage liegt getrennt davon in `rankSearchResults` (`src/features/search/searchRanking.ts`): eine reine Funktion ohne React und ohne Cache-Zugriff, die eine schmale, unveränderliche `SearchView` auf Suchdokumente, Indizes und Kennungsauflösung erhält. Der Cache-Eintrag erfüllt diese Sicht strukturell; `useSearch` ruft die Funktion memoisiert auf. Kennungsklassifikation, Gewichte, Präfixsuche und Gleichstandsregeln sind dort direkt testbar (`searchRanking.test.ts`), Cache-Invalidierung, LRU und Katalogtrennung über die Hook-Tests.

## Filter-System

Filter werden bidirektional mit URL-Suchparametern synchronisiert (`src/hooks/useFilterParams.ts`):

- `sl` — Sicherheitsniveau (`normal-SdT`, `erhöht`)
- `el` — Aufwandsstufe (0–5)
- `mv` — Modalverb (MUSS, SOLLTE, KANN)
- `tags` — Tags
- `zk` — Zielobjekt-Kategorien
- `hw` — Handlungswort
- `dt` — Dokumentationsvorgaben
- `lr` — Link-Relationen (`related`, `required`)
- `sort` — Sortierfeld + Richtung

Die Volltextsuche ist eine eigene Route (`/suche?q=…`) und kein Filter des Katalog-Browsers. Practice- und Topic-Auswahl laufen über die kataloggescopte Route (`/katalog/:catalogKey/:groupId`), nicht über Query-Parameter. Die kanonische Control-URL verwendet ausschließlich `catalogKey + altIdentifier`. Unbekannte oder nicht geladene Katalogschlüssel und unbekannte Alt-Identifier führen ohne globalen Fallback, Control-ID-Auflösung, Redirect oder Legacy-Route zur Not-found-Ansicht.

Siehe [FILTERING.md](./FILTERING.md) für Details.

## Integritätsprüfung

Jeder ausgelieferte Katalog und `vocabularies.json` werden zum Build-Zeitpunkt mit einem eigenen SHA-256-Hash versehen. Zur Laufzeit wird der Hash je Artefakt erneut berechnet und mit **dessen eigenen** Metadaten verglichen. Abweichungen werden in der UI angezeigt und bleiben auf das betroffene Artefakt beschränkt.

Siehe [INTEGRITY.md](./INTEGRITY.md) für Details.

## Content Security Policy

GitHub Pages erlaubt in diesem Setup keine projektspezifischen HTTP-Security-Header. Die Produktionsanwendung setzt deshalb eine Meta-CSP in `index.html`:

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';
```

Die Policy begrenzt Skripte, Datenabrufe und Schriften auf die ausgelieferte Anwendung. Bilder dürfen zusätzlich aus `data:`- und `blob:`-URLs stammen; `blob:` trägt die lokale Evidenzvorschau. Die Policy blockiert Plugin-Objekte und beschränkt `<base>` sowie Form-Ziele auf dieselbe Origin. `font-src 'self'` ist möglich, weil die UI-Schriften lokal unter `public/fonts/` ausgeliefert werden.

`style-src 'unsafe-inline'` ist gesetzt, weil Teile der React-/Tailwind-Oberfläche dynamische Inline-Styles für Interaktionen verwenden. Skripte sind auf `'self'` beschränkt, und die Anwendung lädt keine externen Stylesheet-Origins.

`frame-ancestors` kann nach CSP-Spezifikation nicht wirksam per Meta-Tag gesetzt werden. Ein Framing-Verbot als HTTP-CSP-Header stellt GitHub Pages nicht bereit.

`connect-src 'self'` bildet zusammen mit den Egress-Nachweisen der Browser-Testlane (`src/test/browser/browserEgressGuard.ts`, `src/test/browser/egressOracle.negative.browser.test.ts`) die technische Grundlage dafür, dass Dokumentinhalte das Gerät nicht verlassen. Telemetrie, Fehlerreporting, Synchronisation oder Dokumentinhalte in URL-Parametern ändern die datenschutzrechtliche Rolle des Betreibers gegenüber diesen Daten.

Das Build-Skript `scripts/startPageStyles.mjs` versieht ausschließlich `dist/index.html` mit Inline-CSS für die Klassen des vorgerenderten HTML und stößt den Abruf des vollständigen App-Stylesheets per Preload an. `public/start-page.js` bindet das vollständige Stylesheet ein und startet nach dessen `load`-Ereignis das von Vite unter der Deployment-Basis erzeugte App-Modul. Bei fehlendem JavaScript oder einem fehlgeschlagenen CSS-Abruf bleibt die vorgerenderte Startseite mit ihrem Inline-CSS sichtbar. Bei einem CSS-Ladefehler bietet `public/start-page.js` unter der Einleitung den Link „Erneut laden“ an, der das aktuelle Dokument neu lädt. Routen-Einstiege und `404.html` laden das vollständige Stylesheet als reguläres Stylesheet im HTML-Kopf. Der Einleitungsabsatz verwendet die Versalhöhe von Inter Regular auch für die Ersatzschrift. Beim Vorrendern initialisiert `CatalogProvider` den Katalogzustand ohne laufenden Datenabruf. Ein leerer Platzhalter reserviert die Ladefläche in `HomePage`. Im Browser zeigen Startseite und Seitenleiste ihren jeweiligen Ladestatus während des Katalogabrufs.

## Import-Alias

Das Projekt verwendet den `@/` Alias für projektinterne Importe:

```typescript
import type { Control } from '@/domain/models';
import { parseCatalog } from '@/adapters/oscalAdapter';
```

Konfiguriert in `tsconfig.app.json` (`compilerOptions.paths`) und `vite.config.ts` (`resolve.alias`).

## Umgebungsvariablen

| Variable | Kontext | Beschreibung |
|----------|---------|---------------|
| `VITE_IMPRESSUM_NAME` | App (Build) | Impressum: Name |
| `VITE_IMPRESSUM_STRASSE` | App (Build) | Impressum: Straße |
| `VITE_IMPRESSUM_PLZ_ORT` | App (Build) | Impressum: PLZ und Ort |
| `VITE_IMPRESSUM_EMAIL` | App (Build) | Impressum: E-Mail |
| `BUILD_BASE` | Build | Überschreibt die Deployment-Basis `/` (`vite.config.ts`) |
| `BSI_SNAPSHOT_SHA` | fetch-catalog | Vollständige Commit-SHA für einen festgelegten BSI-Datenstand; ausschließlich der Catalog-Sync fordert mit `latest` ausdrücklich den neuesten Stand an. `latest` ist außerhalb dieser Lane unzulässig. |
| `GH_TOKEN` / `GITHUB_TOKEN` | fetch-catalog | Token für die GitHub-API (optional lokal, gesetzt in CI) |
| `CATALOG_SYNC_APP_CLIENT_ID` | Catalog-Sync | Repository-Variable mit der Client-ID der dedizierten GitHub App |
| `CATALOG_SYNC_APP_PRIVATE_KEY` | Catalog-Sync | Actions-Secret mit dem Private Key der dedizierten GitHub App |
| `CATALOG_SYNC_RULESET_UPDATED_AT` | Catalog-Sync | Audit-Pin der zuletzt vollständig geprüften Ruleset-Version |

Die Impressum-Werte kommen lokal aus `.env.local` (nicht committet, siehe `.env.local.example`) und in CI aus GitHub Actions Secrets.

`import.meta.env.BASE_URL` ist keine setzbare Umgebungsvariable, sondern eine von Vite aus der `base`-Konfiguration generierte Konstante; der projektseitige Override läuft über `BUILD_BASE`.

## CI-Pipeline

Die Pull-Request-Prüfung liegt in zwei Workflows mit unterschiedlichen Ereignislisten. `.github/workflows/ci.yml` führt `documentation-contract` und `catalog-sync-guard`; beide urteilen über die Pull-Request-Metadaten und abonnieren deshalb zusätzlich `edited`. `.github/workflows/validate.yml` führt `validate` (Schema-Verifikation, Node-Versionsquelle, Lint vor dem ersten Netzschritt, Scope-Entscheider direkt hinter Lint, Katalog-Fetch, Profilauflösung, go-oscal-Lauf, Tests mit Coverage, Playwright-Cache mit Browser-Tests, Build und als letzte Schritte desselben Jobs den zizmor-Audit) und abonniert `edited` nicht.

Ohne abonniertes `edited` entsteht bei einer Titel- oder Body-Bearbeitung kein neuer Lauf und damit kein neuer Check-Run; das Ergebnis des letzten Code-Laufs bleibt stehen. Step-Skips innerhalb des einen Jobs erzeugen keine neuen Check-Runs; der Pflichtcheck bleibt genau dieser Lauf.

Der Scope-Entscheider (`scripts/ci-scope.mjs`) schreibt genau einen Wert nach `GITHUB_OUTPUT` (`full`, `docs_only` oder `manifest_only`). Er läuft direkt hinter Lint. Profilauflösung, go-oscal und Build entfallen bei `docs_only` (Upstream-Bytes gegen Manifest + Register ändern sich nicht); bei `manifest_only` misst der Pin-Wechsel Fetch, Profilauflösung, go-oscal und Build gegen den neuen Pin, nur Browser-Cache, Chromium-Installation, Browser-Tests und Egress-Nachweis entfallen. Fetch, Coverage, Lint, Schema-, Policy-, Versions- und zizmor-Gates laufen immer. Der Entscheider holt Base- wie Head-Commit samt Historie in den flachen Checkout, weil der Drei-Punkt-Diff sonst keine Merge-Basis findet; jeder Fetch-/Diff-Fehler fällt fail-closed auf `full` zurück.

Die Jobnamen `validate` und `catalog-sync-guard` sind die vom Preflight erwarteten Required Status Checks (`REQUIRED_CHECKS` in `scripts/catalog-sync-policy.mjs`). Der zizmor-Audit läuft als Schritte im Job `validate` statt als eigener Job, damit ein roter Audit `validate` fehlschlagen lässt.

Beide Workflows tragen eine `concurrency`-Gruppe je `github.ref` und brechen überholte Pull-Request-Läufe ab (`cancel-in-progress` nur für Pull-Request-Läufe; ein laufender manueller `workflow_dispatch` wird nicht abgebrochen).

## Deployment

Das Deployment erfolgt automatisch via GitHub Actions bei Push auf `main` (`.github/workflows/deploy.yml`):

1. Gepinnter Snapshot-Commit wird aus `upstream-manifest.json` gelesen
2. Alle materialisierten Registry-Artefakte werden gegen den BSI-Snapshot validiert; nur `supported`-Daten werden ausgeliefert (`npm run fetch-catalog`)
3. Tests laufen mit Coverage (`npm run test:coverage`)
4. App wird gebaut mit Impressum-Secrets; letzter Build-Schritt ist das Prüfsummen-Manifest `dist/SHA256SUMS` über alle veröffentlichten Dateien
5. `npm run check:deployment-manifest -- --dist dist` prüft, dass das Manifest den fertigen Bestand bytegenau bindet; derselbe Schritt läuft im Pflichtcheck `validate`
6. CycloneDX-App-SBOM der produktiven npm-Abhängigkeiten wird lockfile-basiert erzeugt (`npm sbom --package-lock-only --omit=dev --sbom-format=cyclonedx --sbom-type=application` nach `$RUNNER_TEMP`; nicht unter `dist/`, keine Pages-Auslieferung) und SLSA-Provenance wird generiert — zwei getrennte Attestierungen mit `dist/SHA256SUMS` als einzigem Subject, weil `sbom-path` am Provenance-Schritt dessen Modus ersetzen würde und `actions/attest` mehr als 1.024 Dateien je Subject ablehnt
7. Deployment auf GitHub Pages mit `include-hidden-files: true` am Upload-Schritt: Das Paket enthält alle Dateien aus `dist/` außer Pfadkomponenten `.git` und `.github`, also auch `.well-known/security.txt` und das Manifest

Die Pages-Einstellung des Repositorys trägt `cname: gspp-navigator.furater.com`, `https_enforced: true` und `build_type: workflow` (Pages-API, geprüft am 2026-11-05). Die Custom-Subdomain benötigt einen DNS-`CNAME`-Record beim DNS-Provider ([GitHub: Using a subdomain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/about-custom-domains-and-github-pages#using-a-subdomain-for-your-github-pages-site)). Dieser DNS-Record und die Pages-Custom-Domain-Einstellung sind getrennte Konfigurationen; der Build erzeugt keine `CNAME`-Datei.

Die alte Adresse `https://dfurater.github.io/Grundschutz-Navigator/suche` antwortet mit HTTP 301 und `Location: https://gspp-navigator.furater.com/suche` (HTTP-Messung am 2026-11-05, 18:32 UTC); das Ziel leitet mit HTTP 301 auf `/suche/` weiter, das mit HTTP 200 antwortet (HTTP-Messungen am 2026-11-05, 18:33 UTC). Der Weiterleitungsweg benötigt die veröffentlichte Pages-Site unter ihrer Repository-Adresse, die Pages-Custom-Domain-Einstellung sowie funktionierendes DNS und HTTPS am Ziel. Nach Änderungen dieser Betriebsbedingungen ist der Weiterleitungsweg erneut zu messen.

Eine einzelne Live-Datei prüft `npm run verify:deployment` gegen beide Attestierungen des Manifests und dessen Prüfsumme; Ablauf und Fehlerverhalten: [SLSA Provenance](./INTEGRITY.md#slsa-provenance).

### Gemeinsame Setup-Schicht

Setup und Installation stehen in Composite Actions unter `.github/actions/`, nicht als wortgleiche Blöcke in den Workflows. `setup-node-env` richtet Node ein und installiert; `fetch-pinned-catalog` liest die gepinnte Snapshot-SHA aus `upstream-manifest.json` und holt den Katalog von genau diesem Stand. Die drei Jobs, die gegen den Pin bauen — `validate`, `build-and-deploy` und der Push-Pfad in `sonar.yml` — rufen beide auf.

Die Aufrufer referenzieren beide Actions über die self-repository-Syntax `$/` statt über das arbeitsbereichsrelative `./`. `$/` löst auf das Repository im gerade ausgeführten Commit auf; `./` könnte eine Action laden, die ein vorheriger Schritt erst hineinkopiert hat. Der zizmor-Audit `self-repository` im Pflichtcheck `validate` erzwingt diese Form.

Der Checkout bleibt außerhalb der Actions, weil `ref`, `fetch-depth` und Zweck des Klons je Job abweichen. Zwei Aufrufer bleiben bei einer eigenen Fassung: `greptile-review-nudge` installiert nicht; `update-catalog` fordert mit `BSI_SNAPSHOT_SHA: latest` den neuesten Upstream-Stand an, weil es den Pin fortschreibt statt ihn zu lesen.

Die Node-Version steht ausschließlich in `.nvmrc`. Jedes Setup liest sie über `node-version-file`. `scripts/verify-node-version.mjs` prüft sie gegen `engines.node` aus `package.json` und verbietet Versionsliterale in Workflows und Actions. Der Guard läuft hinter dem Setup-Schritt, ist netzfrei und fail-closed und läuft als `npm run verify-node-version` im Job `validate`.

`scripts/workflowDefinitions.mjs` trägt die gemeinsame Sammlung aus Workflow- und Action-Definitionen. Die Guards, die am Vorkommen statt an einer Dateiliste hängen — Action-Pinning, `npm ci --ignore-scripts`, `persist-credentials: false`, kein `npx`/`npm exec` —, lesen ihr Prüfgut daraus.

### Ausführungsumgebung und Berechtigungen

Wo Abhängigkeiten installiert werden, geschieht es mit `npm ci --ignore-scripts` — an genau einer Stelle, in `.github/actions/setup-node-env`. Der Coverage-Lauf des Deploy-Workflows ruft Vitest über `npm run test:coverage` auf. Kein Workflow ruft ein Binary über `npx` oder `npm exec` auf. Der zizmor-Audit im Job `validate` lässt das Image direkt per Digest laufen (`ghcr.io/zizmorcore/zizmor:1.30.1@sha256:a2eb396d886c053073405c7a980f2139ba2248ec172243cfa3841e57196e8101`) — per `docker pull` plus `docker run --network none` mit `--offline`, `--persona auditor`, Config `.github/zizmor.yml`, ohne Token und mit Read-only-Mount. Alle Actions sind per SHA gepinnt (erzwungen über `scripts/workflow-action-pinning.test.ts`, das auch die Composite Actions unter `.github/actions/` erfasst); der Digest ist der Pin des Binaries. Plain-Output mit Exit non-zero bei Befunden ist das Blockiergate (SARIF exitt immer 0).

Die Standardberechtigung des Deploy-Workflows beschränkt sich auf `contents: read`. Schreibrechte für GitHub Pages, OIDC, Attestations und Artefaktmetadaten besitzt ausschließlich der Job `build-and-deploy`; der vorgeschaltete `idempotency_guard` hat nur Lesezugriffe.

Die generierten Katalog- und Vokabulardaten werden **nie** im Repository committet — sie werden immer frisch zum Build-Zeitpunkt von BSI abgerufen. Der Workflow `.github/workflows/update-catalog.yml` vergleicht die vollständigen Trees der in `sourceRegistry` definierten Monitoring-Wurzeln (`MONITORED_UPSTREAM_ROOTS`). Das Quellregister führt nur Produktartefakte: die Kataloge mit `catalogKey`, je ausgeliefertem Katalog den Pfad seines BSI-Profils (`profileUpstreamPath`) und die Vokabularsammlung. Jede andere `.json`-Datei unter den Monitoring-Wurzeln ist ein Begleitartefakt, das `scripts/companion-artifacts.mjs` im gepinnten Tree entdeckt; sie wird gepinnt, aber nie ausgeliefert. Dateien, die weder Produkt- noch Begleit- oder Vokabulardatei sind, werden als `unclassified` gemeldet und weder gefetcht noch ausgeliefert.

Manifest v2 enthält für jede materialisierte Datei `artifactKey`, `rootType`, `lifecycle`, Pfad, Git-Blob-SHA und Content-SHA-256. Für Produktartefakte stammen Schlüssel, Root-Typ und Lifecycle aus dem Register. Für Begleitartefakte liest der Fetch den Root-Typ aus dem Dokument; der Lifecycle ist `preview`, wenn das Dokument genau eine bekannte OSCAL-Wurzel trägt, seine `metadata.oscal-version` eine Zelle der Versionsmatrix bindet und es das gepinnte Schema erfüllt, sonst `blocked-by-upstream`. Der Schlüssel eines Begleitartefakts stammt aus dem getrackten `upstream-manifest.json`, wenn der Pfad dort steht, sonst aus `deriveCompanionArtifactKey` in `src/domain/sourceRegistry.mjs`, weil `artifactKey` in die Manifest-Signatur eingeht. Produktiv ausgeliefert werden ausschließlich `supported`-Artefakte.

### Policy-gesteuerter Catalog-Sync

`update-catalog.yml` läuft werktags um 07:30 und 17:30 Uhr (Zeitzone `Europe/Berlin`, `schedule` im Workflow) und lässt sich zusätzlich manuell über `workflow_dispatch` starten.

Der Sync verwendet ausschließlich eine auf dieses Repository beschränkte GitHub App. Ihr kurzlebiges Installation-Token wird zur Laufzeit erzeugt und unverändert an `gh` und Git übergeben; es gibt weder einen PAT-Fallback noch Annahmen über das Tokenformat.

Ein erkannter Upstream-Delta durchläuft folgende Lane:

1. Der Workflow checkt explizit `main` aus und prüft Auto-Merge, automatische Branch-Löschung, Ruleset samt Ref-Scope auf `main`, required Checks und CodeQL. `updated_at` muss denselben Zeitpunkt wie das nach vollständigem Admin-Audit gesetzte `CATALOG_SYNC_RULESET_UPDATED_AT` bezeichnen; jede tatsächliche Ruleset-Änderung blockiert bis zur erneuten Prüfung.
2. Der deterministische Branch `chore/catalog-sync-<sha12>` wird neu aus `origin/main` aufgebaut und enthält genau einen Manifest-Commit.
3. Die GitHub App pusht den Branch und erstellt oder aktualisiert den PR.
4. `validate` und `catalog-sync-guard` sind die vom Preflight erwarteten Required Status Checks (`REQUIRED_CHECKS` in `scripts/catalog-sync-policy.mjs`). Der Guard bindet Registry-Metadaten, Begleit- und Vokabularinventur, Blob-SHAs und Content-Hashes an den ausgewählten BSI-Snapshot.
5. Der Workflow fordert ausschließlich GitHub Auto-Merge mit Squash und Branch-Löschung an.
6. `.github/workflows/verify-catalog-merge.yml` verifiziert Merge-Commit und Manifest auf `main`; die Manifestprüfung ruft `node scripts/catalog-sync-guard.mjs --validate-manifest upstream-manifest.json` auf. Der Guard akzeptiert hinter `--validate-manifest` ausschließlich das Argument `upstream-manifest.json`, lehnt jedes andere vor dem Öffnen einer Datei mit festem Fehlertext ab und liest die Datei über `readRegularFileNoFollow`. Die anschließende Deploy-Prüfung liegt in `scripts/verify-catalog-deploy.mjs`: Sie bestätigt den Push-Deploy zum Merge-Commit erst bei terminalem Zustand mit `conclusion = success`. Ein fehlgeschlagener oder unbestätigter Deploy lässt den Verify-Job fehlschlagen. Erscheint gar kein Push-Deploy, werden Merge-Commit und Manifest erneut gegen `main` geprüft, bevor der Workflow den begrenzten Fallback dispatcht.
7. Der Fallback-Dispatch übergibt `dispatch_source=catalog-sync-fallback` an `deploy.yml`, wo der Job `idempotency_guard` (`scripts/check-deploy-idempotency.mjs`) prüft, ob für denselben Commit-SHA bereits ein Deploy-Lauf erfolgreich abgeschlossen wurde. Der Guard kann einen Deploy ausschließlich verhindern, nie erzwingen. Ein manueller `workflow_dispatch` lässt `dispatch_source` leer und deployt immer.

`verify-catalog-deploy.mjs` und `check-deploy-idempotency.mjs` geben Werte aus GitHub-API-Antworten nur über `scripts/deployRunDisplay.mjs` in Logs und Fehlermeldungen aus: Die Run-Adresse entsteht aus dem geprüften `owner/repo` und der Run-ID als positiver sicherer Ganzzahl, `html_url` wird nicht ausgegeben. `status`, `conclusion` und der Vergleichsstatus erscheinen nur bei vollständiger Übereinstimmung mit `^[a-z_]+$`, SHAs nur als 40 kleingeschriebene Hexzeichen; jeder andere Wert erscheint als `unbekannt`. Die Deploy- und Fallback-Entscheidungen vergleichen die unveränderten Antwortwerte. Abruf- und Parsefehler der Idempotenzprüfung erscheinen als fester Text.

#### Manifestregel des Guards

`catalog-sync-guard.mjs` rechnet den PR-Diff als Drei-Punkt-Diff gegen die Merge-Basis (`<base>...<head>`) — dieselbe Bezugsgröße, die GitHub für „Files changed" verwendet. Berührt dieser Diff `upstream-manifest.json` nicht und trägt die PR weder Sync-Branchnamen noch Sync-Titel, passiert sie ohne Netzzugriff. Für jede andere PR gilt eine Regel:

1. Kein Diff-Pfad liegt unter `scripts/` oder `.github/`, weil CI den Guard aus dem PR-Head ausführt.
2. Altes und neues Manifest bestehen das v2-Schema mit offiziellem Repository.
3. Das neue Manifest passt zum Register im Head (`validateCatalogSyncManifest`): Produkteinträge gleichen dem Register in Schlüssel, Pfad, Root-Typ und Lifecycle, jedes registrierte Profil ist enthalten, Begleiteinträge liegen unter einer Monitoring-Wurzel und tragen einen eindeutigen, grammatikkonformen Schlüssel.
4. Der neue Snapshot ist gleich oder voraus (`verifySnapshotProgress`). Bei gleichem Snapshot entfällt nur dieser Schritt; der Lane-PR verlangt immer einen vorauslaufenden Snapshot.
5. `verifySnapshotFiles` prüft jede Datei gegen Tree, Blob und Inhalt, vergleicht die Begleitmenge des Manifests mit der im Tree entdeckten Menge und prüft Root-Typ und Lifecycle jedes Begleitartefakts gegen sein Prüfergebnis.

Auto-Merge erhält nur der Lane-PR: Branch `chore/catalog-sync-<sha12>` passend zum neuen Snapshot, exakter Titel und ein Diff, der ausschließlich `upstream-manifest.json` ändert (`validateCatalogSyncPullRequest`). Ein PR, der Register und Manifest gemeinsam ändert, durchläuft dieselbe Regel und wird regulär gemergt.

Bei fehlender oder abweichender vom Preflight geprüfter Policy, einem API-Fehler, unerwartetem Diff oder fehlendem `autoMergeRequest` bricht der Workflow ab.

### Inhalts-Übernahme und Release-Vorbereitung

Vier Linien mit vier getrennten Aufgaben: Die Produktionslane (`update-catalog.yml`) stellt den Manifest-PR nach `main`. Die Übernahme-Lane (`.github/workflows/backmerge-main-to-develop.yml` → `scripts/backmerge-main-to-develop.mjs`) bringt den Inhalt nach `develop`. Die Release-Lane (`.github/workflows/release-prepare.yml` → `scripts/release-prepare.mjs`) erzeugt den Freigabe-PR. Die Cherry-Pick-Lane (`.github/workflows/cherry-pick-prepare.yml` → `scripts/cherry-pick-prepare.mjs`) bringt einzelne `develop`-Commits ohne Release nach `main`. Übernahme-, Release- und Cherry-Pick-Lane mergen nichts und löschen keine Branches; die Produktionslane fordert für ihren Manifest-PR den automatischen Squash-Merge mit Branch-Löschung an (`gh pr merge --auto --squash --delete-branch`).

Die Übernahme überträgt die **Änderung**, nicht den Zustand. Jede Klasse hat deshalb ihre eigene Bezugsgröße. Bedingung und Bezugsgröße von M1 bis M3 beziehen sich auf den Quellstand des Laufs: `origin/main`, außer der erste offene Cherry-Pick blockiert (siehe Cherry-Pick-Übernahme); dann ist es der erste Elternteil von dessen Squash-Commit.

| Klasse | Bedingung | Branch | Bezugsgröße | Merge-Methode |
| --- | --- | --- | --- | --- |
| Reparatur | Ancestry einer abgeschlossenen M2-/M3-Übernahme fehlt | `chore/backmerge-main-to-develop` | ausschließlich Historie; der Pull Request ändert keine Datei | Merge-Commit |
| Cherry-Pick | ein gemergter PR mit Base `main` und Branchpräfix `cherry-pick/`, dessen Merge-Commit nicht von `develop` erreichbar ist | `chore/backmerge-main-to-develop` | ausschließlich Historie über `git merge -s ours`; der Pull Request ändert keine Datei | Merge-Commit |
| M1 | ausschließlich `upstream-manifest.json` bewegt, `snapshotCommitSha` wechselt | `chore/catalog-import-to-develop` | Vorbedingung: develops Manifest ist byte-identisch mit dem an irgendeinem vom Quellstand erreichbaren Commit | Squash zulässig |
| M2 | `upstream-manifest.json` und `src/domain/sourceRegistry.mjs` gemeinsam bewegt | `chore/backmerge-main-to-develop` | Drei-Wege-Merge gegen `git merge-base <Quellstand> origin/develop`; der Zielzustand muss die lokal prüfbaren Teile der Manifestregel erfüllen (`migrationContractHolds`: kein Pfad unter `scripts/` oder `.github/`, Snapshot gleich oder laut `verifySnapshotProgress` voraus, beide Manifeste v2-gültig, `--validate-manifest` des Guards im Ergebnisstand grün) | Merge-Commit |
| M3 | Inhalt ohne Manifestpfad | `chore/backmerge-main-to-develop` | Drei-Wege-Merge gegen dieselbe Basis | Merge-Commit |
| Konflikt | Manifest bewegt, aber weder M1 noch M2 greift | entfällt | — | kein PR, Lauf schlägt mit Befund fehl |

M1 arbeitet mit einer Vorbedingung statt mit einer Patch-Basis: Übernommen wird der Sprung auf das Manifest des Quellstands, nie ein Einzelschritt. Ist der Quellstand der Stand vor einem blockierten Cherry-Pick, trägt der M1-PR dieses Manifest, auch wenn `origin/main` ein neueres trägt; der Guard prüft ihn wie jeden M1-PR gegen das Manifest auf `develop` und den BSI-Snapshot, nicht gegen die `main`-Spitze. Das neuere Manifest übernimmt ein späterer Lauf, nachdem der Pick verbunden ist. Weil die Vorbedingung inhaltsbasiert ist, braucht M1 keine Historie und darf gesquasht werden. Ein gesquashter M1 schreibt die gemeinsame Basis nicht fort; ein anschließender M2-Merge kollidiert dann, und die Auflösung ist Handarbeit.

Die Ancestry-Prüfung abgeschlossener M2- und M3-Übernahmen läuft vor dem Leerlauftest. Der Quell-SHA wird dem PR als Marke `<!-- backmerge-source: <sha> -->` im Body zugeordnet. Geprüft wird fail-closed: Der markierte SHA muss von der PR-Spitze erreichbar sein, danach ob er Vorfahr von `develop` geworden ist. Eine fehlende Marke ist ein Fehler. Fehlt die Ancestry, entsteht der wiederherstellende PR, und der Lauf endet trotzdem mit einem Fehler.

Die Reparatur ist der **alleinige** Gegenstand ihres Laufs; eine gleichzeitig anstehende Inhaltsübernahme folgt erst im Lauf nach ihrem Merge. Der Reparatur-PR hat einen leeren Drei-Punkt-Diff und passiert den Guard ohne Netzzugriff.

Der Leerlauftest vergleicht das **Ergebnis** der Übernahme mit dem aktuellen `develop`-Baum. Überlappende Läufe aus `push main` und `push develop` serialisiert eine `concurrency`-Gruppe ohne `cancel-in-progress`.

Die Release-Vorbereitung erzeugt einen kurzlebigen Branch `release/<sha12>` aus aktuellem `origin/main` und mergt den freigegebenen `develop`-SHA hinein. Die Eingabe ist zwingend ein 40-stelliger Kleinbuchstaben-SHA. Zwei Bedingungen gelten vor dem PR: `git merge-base --is-ancestor origin/main <head>`, und der resultierende Baum entspricht exakt dem Baum des freigegebenen `develop`-SHA. Trägt `main` noch Inhalt, den `develop` nicht hat, stoppt die Freigabe. Der PR-Body trägt die Marke `<!-- release-source: <sha> -->`; der Job `catalog-sync-guard` rechnet die Bedingung bei jedem `synchronize`-Ereignis nach (genau eine Marke, markierter Stand auf `origin/develop`, Baum des Heads gleich dem markierten Commit). Die Prüfung greift an Base `main` plus Branchpräfix `release/`.

Die Cherry-Pick-Vorbereitung nimmt ein Issue (`GSPP-123`) und einen oder mehrere 40-stellige Kleinbuchstaben-SHAs von `origin/develop` in `develop`-Reihenfolge entgegen; Merge- und Wurzel-Commits sind als Quelle ausgeschlossen. Sie wendet je Quelle `git cherry-pick -x` auf aktuellem `origin/main` an. Ist ein Pick nicht konfliktfrei, entstehen weder Branch noch PR, und die Meldung nennt den Commit. Sonst pusht sie `cherry-pick/<issue>-<sha12 der ersten Quelle>` und stellt einen PR nach `main` mit der Merge-Methode Squash und je Quelle der Marke `<!-- cherry-pick-source: <sha> -->` in Reihenfolge. Der Job `catalog-sync-guard` prüft an Base `main` plus Branchpräfix `cherry-pick/` bei jedem Head-Ereignis, und die Vorbereitung prüft vor dem Push dasselbe:

- mindestens eine Marke, keine doppelt, jede Quelle auf `origin/develop` und Vorfahr der nächsten,
- `origin/main` ist Vorfahr des Heads,
- jeder Merge-Commit in `origin/main..<head>` hat zwei Eltern und trägt den Baum, den `git merge-tree --write-tree` konfliktfrei aus ihnen errechnet,
- die Nicht-Merge-Commits in `origin/main..<head>` entsprechen den Marken in Anzahl und Reihenfolge, je Paar mit gleichem Patch aus `git diff-tree --patch --binary`, verglichen ohne `index`-Zeilen und ohne Zeilennummern der Hunk-Köpfe. Kontextzeilen und Leerraum zählen mit; ein Pick mit anderem Kontext als seine Quelle besteht nicht.

Ein Cherry-Pick-PR zweigt von `main` ab und führt `ci.yml` und `scripts/cherry-pick-prepare.mjs` in der Fassung von `main` samt gepicktem Inhalt. Nach dem Squash-Merge verbindet die Übernahme-Lane die Historie in der Klasse Cherry-Pick, bevor sie M1 bis M3 klassifiziert. Sie verlangt je PR mindestens eine Marke, den Merge-Commit auf `main`, dessen Baum gleich dem Baum der PR-Spitze, und für die PR-Spitze gegen den ersten Elternteil des Merge-Commits dieselben Bedingungen wie der Guard. Weil `-s ours` alles verwirft, was `main` bis zum Squash trägt, verbindet der Lauf einen Pick nur, wenn ein Merge des `main`-Stands vor dem Squash den Baum des Übernahme-Branches nicht ändert (`git merge-tree --write-tree`). Fehlt dieser Inhalt schon vor dem ersten offenen Pick, übernimmt der Lauf zuerst den Stand vor dessen Squash über M1 bis M3, und der Lauf nach dem Merge dieser Übernahme verbindet den Pick; fehlt er erst vor einem späteren Pick, verbindet der Lauf nur die Picks davor. Mehrere offene Cherry-Picks verbindet ein PR in `main`-Reihenfolge. Kandidaten sind die Commits aus `git rev-list --first-parent origin/main --not origin/develop`; eine GraphQL-Abfrage je 50 Kandidaten liefert über `associatedPullRequests` die zugehörigen Pull Requests, von denen nur gemergte PRs mit Base `main`, Branchpräfix `cherry-pick/` und diesem Commit als Merge-Commit zählen. Nach seinem Merge ist der Squash-Commit Vorfahr von `develop`, und die Release-Vorbereitung erzeugt wieder einen Head mit `develop`-Baum und `origin/main` als Vorfahr.

## Versionierte Review-Policy

Gitar, Greptile und CodeRabbit prüfen dieses Repository parallel und gleichrangig. Regeln sind versioniert, haben genau eine Autorenquelle, und alles Weitere wird daraus deterministisch erzeugt.

Die Autorenquelle besteht aus zwei Dateien: `scripts/review-policy.rules.mjs` trägt die Regeltabelle als reine Daten — Regel-ID, Scope und Regeltext. `scripts/review-policy.mjs` trägt Generator, Drift-Guard und CLI. Erzeugt werden fünf Adapter: `docs/REVIEW_INVARIANTS.md`, `.gitar/review/invarianten.md`, `.greptile/config.json`, `.greptile/files.json` und `.coderabbit.yaml`. `npm run review-policy` erzeugt neu, `npm run review-policy:check` schlägt bei jeder manuellen Abweichung fehl und läuft als Pflichtschritt im CI-Job `validate`.

Der Guard prüft neben der Byte-Gleichheit der erzeugten Dateien, dass keine Anweisungsfläche an der Autorenquelle vorbei existiert: Dateien unter den von den Reviewern gelesenen Verzeichnissen (`.gitar`, `.greptile`, `.cursor`, `.coderabbit` in jeder Verzeichnistiefe, `.github/skills` an der Wurzel) sowie die Einzeldateien `.cursorrules`, `greptile.json`, `.coderabbit.yaml`, `.coderabbit.yml` und `.coderabbit.config.ts` (ebenfalls in jeder Tiefe), die nicht aus dem Generator stammen, sind Drift. Ein von Hand angelegtes `.greptile/rules.md` oder ein `.coderabbit.yaml` außerhalb der Wurzel fällt damit auf. Aufgezählt wird die Fläche über `git ls-files --cached --others --exclude-standard`, also genau die Menge der Pfade, die im PR-Head landen können. Ist der Index nicht lesbar, schlägt der Guard fehl.

### Greptile-Adapter

`.greptile/config.json` trägt auf oberster Ebene ausschließlich `rules` und keine einzige Review-Einstellung. `statusCheck` wird nicht gespiegelt: Die Dashboard-Schwelle „Required confidence to pass = 5" hängt an der Einstellung „Use Status Checks", für die `config.json` kein Feld kennt. Ein Test hält `config.json` fail-closed auf genau einen Schlüssel der obersten Ebene.

Der Adapter schreibt Greptiles strukturiertes Regelformat `config.json`: Nur dort sind Schlüssel und Scope eigene Felder und damit maschinell gegen die Autorenquelle prüfbar. Der Regeltext steht präfixfrei in `rule`, der Schlüssel in `id`.

`.greptile/files.json` bildet die Datei-Kontexte ab.

Fallstrick: Greptiles `strictness` ist invers zu seiner Beschriftung (`1` = ausführlich, `3` = nur Kritisches; die Stufe Low entspricht `strictness: 1`). Der Adapter setzt das Feld nicht.

### CodeRabbit-Adapter

`reviews.path_instructions` führt jede globale Regel mit `path: "{**,**/.*,**/.*/**}"` und jede gescopte Regel einmal je Scope-Glob. CodeRabbit wertet Globs nach Minimatch aus, wo `**` keine Punkt-Segmente trifft; das globale Muster deckt Pfade mit höchstens einem Punkt-Segment ab, und ein Test hält alle versionierten Pfade in dieser Menge. Weil CodeRabbit kein eigenes Schlüsselfeld kennt, beginnt `instructions` mit `<Regelschlüssel>: `. Jeder Datei-Kontext erscheint als Eintrag `Datei-Kontext: Ziehe <Pfad> beim Review heran.` samt Beschreibung, je Scope oder mit dem globalen Muster. Schema v2 begrenzt `instructions` auf 20.000 Unicode-Codepoints; `assertPolicyIsWellFormed` weist einen längeren Regeltext oder Datei-Kontext zurück, damit `npm run review-policy:check` fehlschlägt, statt dass CodeRabbit die ungültige Datei still ignoriert.

`knowledge_base.code_guidelines.enabled: false` hält Guideline-Dateien wie `AGENTS.md`, `CLAUDE.md` oder `.cursorrules` aus dem Review heraus, `knowledge_base.opt_out: true` schaltet gespeicherte Learnings ab. Die Regeln stammen damit allein aus der Autorenquelle.

`scripts/review-policy.test.ts` validiert die erzeugte Konfiguration netzfrei mit Ajv (Draft 2020-12) gegen `scripts/fixtures/coderabbit-schema.v2.json` und prüft vorher deren SHA-256 gegen einen Pin im Test. Schema v2 setzt auf oberster Ebene, unter `reviews` und unter `knowledge_base` `additionalProperties: false`; ein unbekannter Schlüssel lässt den Test fehlschlagen.

CodeRabbit ist kein Pflicht-Check der Rulesets für `develop` und `main`. Beide Rulesets setzen in der Pull-Request-Regel `required_review_thread_resolution: true`: Jeder offene Review-Thread, also auch jeder Inline-Befund von Gitar, Greptile oder CodeRabbit, sperrt den Merge, bis er erledigt ist. `required_approving_review_count` ist `0`, weil `scripts/catalog-sync-policy.mjs` das für die Katalog-Sync-Lane auf `main` verlangt. Der Check-Run `CodeRabbit` endet bei übersprungenem Review als `skipped` und bei rate-limitiertem Review als `neutral`; GitHub wertet beide Zustände wie einen bestandenen Check, ohne dass ein Review lief. Ein bestandener Check belegt deshalb allein kein Review.

### Erzwungene Auslösung bei leerem Reviewumfang

Greptile wendet anbieterseitige Ignore-Patterns bereits vor der Auslösung an. Bleibt danach keine Datei übrig, legt es weder Review-Lauf noch Merge-Request-Datensatz an. Das Ruleset für `main` verlangt `Greptile Review` als Pflicht-Check; dort steht ein so übersprungener Pull Request dauerhaft auf `mergeStateStatus: BLOCKED`. Das Ruleset für `develop` verlangt den Check nicht. Betroffen ist die Klasse der Diffs, die ausschließlich `package-lock.json` ändern.

`.github/workflows/greptile-review-nudge.yml` schließt die Lücke über eine Erwähnung: Sie bewegt Greptile zu einem echten Review auf demselben Head und stellt damit echte Reviewabdeckung her. Ein selbst gebauter Check gleichen Namens ist ausgeschlossen.

Ausgelöst wird über `issue_comment`, gefiltert auf Kommentare an Pull Requests und auf `greptile-apps[bot]` als Autor. Die Bedingung für die Erwähnung ist der Zustand, der auf `main` den Merge blockiert: Auf dem frisch gelesenen Head-SHA fehlt ein Check-Run namens `Greptile Review`. Ein unsichtbarer Marker mit dem Head-SHA im eigenen Kommentar begrenzt die Erwähnung auf eine je Head. Eine `concurrency`-Gruppe je Pull Request serialisiert die Läufe, mit `cancel-in-progress: false`.

Der Workflow checkt den Default-Branch aus, nie den PR-Head — fremder Code läuft zu keinem Zeitpunkt. Die Job-Berechtigungen sind auf `contents`, `checks` und `pull-requests` lesend plus `issues` schreibend beschränkt. `issue_comment` feuert nur von der Fassung auf dem Default-Branch; eine Änderung am Workflow wirkt erst nach ihrem Merge.

### `sonar-project.properties`

SonarQube Cloud analysiert dieses Repository per CI-Analyse. `.github/workflows/sonar.yml` startet den Scanner bei jedem Push nach `main` und `develop`. Für Pull Requests liegt er als Job `sonarqube` in `.github/workflows/validate.yml`: Er hängt über `needs: validate` am Pflichtcheck und lädt dessen `coverage/lcov.info` als Artefakt herunter, statt die Suite ein zweites Mal zu rechnen. Der Required Status Check heißt `SonarCloud Code Analysis` und wird von der SonarQubeCloud-App gesetzt, nicht vom Namen des Jobs.

Weil der Coverage-Lauf damit im Pflichtcheck `validate` liegt, greifen dort auch die in `vite.config.ts` gepinnten Vitest-Schwellen. Die Analyseparameter umfassen Projektschlüssel und Organisation, den lcov-Pfad (`coverage/lcov.info`, erzeugt durch `npm run test:coverage`) sowie eine Duplikatsausnahme: `sonar.cpd.exclusions=scripts/review-policy.rules.mjs`.

Der Grund ist eine Eigenschaft der Copy-Paste-Erkennung: CPD normalisiert Literale, und die strukturgleichen Tabelleneinträge werden dadurch zwangsläufig als Duplikat gemeldet, ohne dass Verhalten kopiert wäre. Weil `sonar.cpd.exclusions` ausschließlich dateiweit greift, liegen Datentabelle und Generator in getrennten Dateien; Generator, Drift-Guard und CLI bleiben so in der Duplikatsprüfung. Ausgenommen ist allein die Duplikatsmessung auf der Datentabelle.

Die Datei wirkt aus dem PR-Head heraus. Ein PR könnte sich damit selbst eine Gate-Ausnahme erteilen, weshalb sie in `AGENTS.md` zu den Review-Policy-Pfaden zählt: Wer sie anfasst, braucht ein Agenten-Cross-Review. Dasselbe gilt für `.github/workflows/sonar.yml`, `.github/workflows/validate.yml` und `scripts/sonar-token-guard.mjs`. Ob die Analyse überhaupt läuft, entscheidet in beiden Workflows `scripts/sonar-token-guard.mjs`: Fehlt das Secret bei einem Fork-Beitrag, überspringt der Guard die Analyse mit einer sichtbaren Notice; fehlt es im eigenen Repository, schlägt der Lauf fehl.

## Siehe auch

- [DOMAIN_MODELS.md](./DOMAIN_MODELS.md) — Domänenmodelle
- [FILTERING.md](./FILTERING.md) — Filter-System
- [INTEGRITY.md](./INTEGRITY.md) — Integritätsprüfung
- [PERSISTENCE.md](./PERSISTENCE.md) — Persistenzvertrag für lokale Arbeitsbereiche
- [REVIEW_INVARIANTS.md](./REVIEW_INVARIANTS.md) — erzeugte Review-Invarianten (nicht von Hand bearbeiten)
- [VOCABULARY.md](./VOCABULARY.md) — Vokabular-System
