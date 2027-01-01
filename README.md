# Grundschutz++ Navigator

Finde passende Sicherheitsanforderungen in den Katalogen des BSI, teile die gefilterte Liste per Link oder lade sie als CSV-Datei herunter.

Inoffizielles Community-Projekt, kein Angebot des BSI.

**[Live-Demo öffnen](https://gspp-navigator.furater.com/)** · Ohne Konto und ohne Installation

<img src="docs/assets/navigator-katalog.png" width="1040" alt="Grundschutz++ Navigator mit dem Umschalter „Katalog | Arbeitsbereich“ in der Kopfzeile, „Katalog“ ist gewählt. Links steht unter „Katalog / Grundschutz++“ die aufgeklappte Praktik „Berechtigung“ mit ihren Themen. Über der Kontrollliste stehen die Auswahlmenüs „Grundschutz++“ und „Berechtigung“. Rechts sind „normal-SdT“, „MUSS“ und „SOLLTE“ ausgewählt.">

## In drei Schritten zur gefilterten Liste

1. **Katalog wählen.** Öffne den [Anwenderkatalog Grundschutz++](https://gspp-navigator.furater.com/katalog/gspp/). Wähle im Menü „Alle Kontrollen“ die Praktik „Berechtigung“.
2. **Filtern und nachlesen.** Die Filter findest du rechts, auf dem Smartphone hinter dem Filtersymbol. Wähle unter „Sicherheitsniveau“ den Wert „normal-SdT“ und unter „Modalverben“ die Werte „MUSS“ und „SOLLTE“. Tippe auf dem Smartphone auf „Schließen“. Suche in der Liste die Kontrolle „Verfahren und Regelungen“ und öffne sie über ihren Titel.
3. **Liste teilen oder herunterladen.** Öffne mit dem Pfeil neben der Kontroll-ID wieder die Liste. Kopiere die Adresse aus dem Browser, um die gefilterte Ansicht zu teilen. Für die CSV-Datei wählst du „CSV Export“, auf dem Smartphone das Download-Symbol und dann „Aktuelle Ansicht“.

## Arbeitsbereich für eigene Dokumente

Im Arbeitsbereich ordnest du OSCAL-Dokumente lokal in Informationsverbünden: Profile und Systemsicherheitspläne kannst du importieren, bearbeiten und exportieren. Du öffnest ihn mit dem Umschalter „Arbeitsbereich“ im Kopf der App, auf schmaleren Bildschirmen im Menü. Fehlt der Umschalter in der Live-Demo, [starte die App lokal](#lokal-starten) aus dem Branch `develop`. Einzelheiten zur Speicherung stehen unter [Persistenz](docs/PERSISTENCE.md).

## Wofür eignet sich der Navigator?

- **Sicherheitsbeauftragte** finden über eine ID oder ein Stichwort die passende Kontrolle und können Anforderungen und Umsetzungshinweise nachlesen.
- **Für ein Audit** kannst du Kontrollen nach Schutzziel oder Aufwand filtern und eine eigene Auswahl für die Prüfung exportieren.
- **Für den Einstieg** kannst du die Kataloge nach Praktiken und Themen durchgehen und Begriffe in den BSI-Vokabularen nachschlagen.
- **Für eigene OSCAL-Dokumente** gibt es den [Arbeitsbereich](#arbeitsbereich-für-eigene-dokumente) mit Informationsverbünden, die du als Sicherungsdatei exportieren kannst.

Zur Auswahl stehen „Anwenderkatalog Grundschutz++“, „Supply Chain Security“, „DIVA“ und „WLAN-Personal- und Gastnetze“. Die Katalogauswahl nennt bei Grundschutz++ die Norm „§ 44 Abs. 1 BSIG“ und bei DIVA die Zielgruppe „Bundesbehörden“.

Das BSI veröffentlicht die Kontrollen in [OSCAL](https://pages.nist.gov/OSCAL/), einem maschinenlesbaren Datenformat für Sicherheitsanforderungen.

## Daten und Datenschutz

**Herkunft und Datenstand.** Die Kataloge stammen aus der [Stand-der-Technik-Bibliothek des BSI](https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek). [upstream-manifest.json](upstream-manifest.json) legt den Stand für den Build fest.

**Datenschutz.** Suche, Filterung und CSV-Export laufen im Browser. Die App setzt keine Cookies und verwendet weder Tracking noch Analytics. Suchbegriffe und Filter stehen in der Adresse. Wer den Link erhält, kann sie lesen. Beim Öffnen oder Neuladen der Seite erhält auch GitHub Pages die Adresse mit diesen Angaben. Dokumente des Arbeitsbereichs liegen unverschlüsselt in deinem Browserprofil, und der Betreiber hat keine Kopie davon. Der Browser kann sie entfernen, etwa bei knappem Speicherplatz. Die einzige Sicherung ist eine Sicherungsdatei, die du selbst exportierst. Mehr dazu in der [Datenschutzerklärung](https://gspp-navigator.furater.com/datenschutz/).

**Lizenzen.** Für die BSI-Daten gilt [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.de), für den App-Code die [AGPL v3 oder neuer](LICENSE). Hinweise zu Drittkomponenten stehen in [NOTICE](NOTICE).

## Sicherheit

„Verifiziert“ in der Fußzeile bedeutet, dass die Prüfsumme des geladenen Katalogs mit dem beim Build erfassten Wert übereinstimmt. Die App bewertet die fachliche Richtigkeit der BSI-Inhalte nicht.

Die [Content Security Policy](docs/ARCHITECTURE.md#content-security-policy) steht als Meta-Tag im HTML, weil GitHub Pages für die App keine eigenen HTTP-Header erlaubt. Die Direktive `frame-ancestors` wirkt dort nicht, sodass fremde Seiten die App einbetten können.

Melde Sicherheitslücken vertraulich wie in [SECURITY.md](SECURITY.md) beschrieben. Technische Details findest du unter [Integritätsprüfung](docs/INTEGRITY.md), [OSCAL-Validierung](docs/OSCAL_VALIDATION.md) und [Build-Attestierung und SBOM](docs/INTEGRITY.md#slsa-provenance).

<details>
<summary>Eine Datei der Live-Demo selbst prüfen</summary>

Für die Prüfung im geklonten Repository brauchst du Node.js, curl und eine angemeldete [GitHub CLI](https://cli.github.com/). Diese Befehle laden das Prüfsummen-Manifest und eine Beispielseite herunter und zeigen die Commit-SHA des letzten erfolgreichen Deployments an.

```bash
curl -sSo SHA256SUMS https://gspp-navigator.furater.com/SHA256SUMS
curl -sSo GC.html https://gspp-navigator.furater.com/katalog/gspp/GC/index.html
gh run list --repo dfurater/Grundschutz-Navigator --workflow deploy.yml --branch main --status success --limit 1 --json headSha --jq '.[0].headSha'
```

Ersetze `<commit-sha>` durch die ausgegebene SHA. Der Befehl prüft die beiden Attestierungen des Manifests für diesen Commit (SLSA-Provenance und CycloneDX-SBOM) und anschließend die Prüfsumme der heruntergeladenen Datei. `--path` bezeichnet ihren Pfad im Manifest.

```bash
npm run verify:deployment -- --manifest SHA256SUMS --file GC.html --path katalog/gspp/GC/index.html --source-sha <commit-sha>
```

Den Ablauf der Veröffentlichung beschreibt die [Dokumentation zum Deployment](docs/ARCHITECTURE.md#deployment).

</details>

[![Deploy](https://github.com/dfurater/Grundschutz-Navigator/actions/workflows/deploy.yml/badge.svg)](https://github.com/dfurater/Grundschutz-Navigator/actions/workflows/deploy.yml)
[![App-Code: AGPL v3](https://img.shields.io/badge/App--Code-AGPL%20v3-green)](LICENSE)
[![Katalogdaten: CC BY-SA 4.0](https://img.shields.io/badge/Katalogdaten-CC%20BY--SA%204.0-blue)](https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek)

## Qualitätssicherung

Für Pull Requests nach `develop` und `main` verlangen die GitHub-Rulesets die erfolgreichen Checks `validate`, `catalog-sync-guard` und `documentation-contract`, die Erfüllung der Code-Scanning-Regel für CodeQL und die Auflösung aller Review-Threads. Auf `main` ist zusätzlich `SonarCloud Code Analysis` erforderlich.

### Prüfungen bei jedem Pull Request

- [`validate`](.github/workflows/validate.yml) prüft Node-Version, OSCAL-Schemas, Review-Regeln und dokumentierte Versionen. Bei [reinen Dokumentationsänderungen](docs/ARCHITECTURE.md#ci-pipeline) (`docs_only`) prüft der Guard zusätzlich den Verzeichnisbaum, die dokumentierten ESLint-Regeln und die Verträge der projekteigenen OSCAL-Properties.
- Bei `full` und `manifest_only` laufen außerdem Lint, zizmor, Tests mit festen Coverage-Mindestwerten, Produktions-Build, Manifestprüfung und SonarQube. Browser-Tests mit Netzwerksperre laufen nur bei `full`.
- `documentation-contract` und `catalog-sync-guard` ([ci.yml](.github/workflows/ci.yml)): Jede Codeänderung muss angeben, ob und wo sie die Dokumentation anpasst; Änderungen am Datenstand des BSI werden gegen die Quelle geprüft.
- Bei Code- und Manifeständerungen verlangt `validate` ein bestandenes SonarQube Quality Gate. Bei Forks entfällt der Scan und der fehlende Nachweis blockiert diese PRs. Solange `main-release` den separaten Sonar-Check verlangt, bleiben reine Doku-PRs nach `main` auch bei erfolgreichem `validate` für den Merge gesperrt. Der Doku-Lauf startet keinen Scanner, der diesen Check liefern könnte.
- CodeQL über das Code Scanning von GitHub, als Regel im Ruleset von `develop` und `main`.

[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=gspp&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=gspp)
[![Bugs](https://sonarcloud.io/api/project_badges/measure?project=gspp&metric=bugs)](https://sonarcloud.io/summary/new_code?id=gspp)
[![Code Smells](https://sonarcloud.io/api/project_badges/measure?project=gspp&metric=code_smells)](https://sonarcloud.io/summary/new_code?id=gspp)

Greptile, Gitar und CodeRabbit ergänzen die Prüfungen mit KI-Reviews. Die Rulesets verlangen für keines der drei Werkzeuge einen eigenen Status-Check. Auch von ihnen eröffnete Review-Threads müssen vor dem Merge aufgelöst sein. Die [Review-Regeln](docs/REVIEW_INVARIANTS.md) beschreiben die Prüfkriterien.

`develop` ist die Integrationslinie, `main` die Release-Linie. Jede Zusammenführung in `main` ist ein Release: Der Deploy-Workflow baut die App neu, führt die Tests aus, erstellt die Attestierungen und veröffentlicht auf GitHub Pages. Die einzige automatische Ausnahme sind neue BSI-Datenstände: Sie gelangen über einen eigenen Abgleich direkt nach `main`, wenn alle Pflichtprüfungen bestehen und der Abgleich den neuen Stand gegen die BSI-Quelle verifiziert hat. Details: [Policy-gesteuerter Catalog-Sync](docs/ARCHITECTURE.md#policy-gesteuerter-catalog-sync).

## Lokal starten

Voraussetzung ist Node.js 22.23.4 oder neuer. Ein GitHub-Token in `GH_TOKEN` ist optional und erhöht die API-Rate-Limits beim Laden der Katalogdaten.

```bash
git clone https://github.com/dfurater/Grundschutz-Navigator.git
cd Grundschutz-Navigator
npm run setup
npm run dev
```

Nach dem Klonen ist der Standardbranch `develop` ausgecheckt.

`npm run setup` installiert die Abhängigkeiten, prüft die OSCAL-Schemas und lädt die Katalogdaten in dem Stand, den `upstream-manifest.json` festlegt. Sind die lokalen Daten schon aktuell, entfällt das Laden; `npm run setup -- --force` erzwingt es. Danach läuft die App unter http://localhost:5173. Für die Impressum-Angaben kannst du optional `.env.local.example` nach `.env.local` kopieren; Tests und Build laufen auch ohne.

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver |
| `npm run test` | Tests einmal ausführen |
| `npm run test:coverage` | Tests mit Coverage-Bericht |
| `npm run lint` | ESLint |
| `npm run preflight` | Ausgewählte Prüfungen aus `validate` und lokale Duplikatmessung |
| `npm run check:duplication` | Schätzt den Duplikatanteil neuer Quellzeilen mit jscpd. Über 4 % schlägt der Lauf fehl. Maßgeblich ist SonarCloud mit 3 % |
| `npm run build` | Produktions-Build nach `dist/` |

## Mitmachen

Issues und Pull Requests sind willkommen. Pull Requests gehen gegen `develop`. Bitte führe vorher aus:

```bash
git fetch origin develop
npx playwright install chromium
npm run preflight
```

Preflight vergleicht standardmäßig mit dem lokalen Stand von `origin/develop`. Ein veralteter Stand kann zusätzliche Codeänderungen in den Vergleich einbeziehen. Bei sauberem Arbeitsbaum entfallen die Browser-Tests für reine Dokumentationsänderungen und für Änderungen allein an `upstream-manifest.json`. Die [Architektur](docs/ARCHITECTURE.md#lokaler-vorlauf-vor-dem-push) beschreibt den Prüfumfang. `CI_ONLY` in [scripts/preflight.mjs](scripts/preflight.mjs) nennt die ausgelassenen Prüfungen und Gründe.

Die [Pull-Request-Vorlage](.github/pull_request_template.md) fragt unter anderem, ob die Änderung die Dokumentation betrifft. Externe Pull Requests durchlaufen dieselben Prüfungen wie alle anderen (siehe [Qualitätssicherung](#qualitätssicherung)). Sicherheitslücken bitte nicht als Issue melden, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.

## Weiterführende Dokumentation

- [Architektur](docs/ARCHITECTURE.md): Schichten, Datenfluss, Routen, Content Security Policy, Deployment und Catalog-Sync
- [Domänenmodelle](docs/DOMAIN_MODELS.md): Typen, Anreicherung und Abbildung auf OSCAL
- [Integritätsprüfung](docs/INTEGRITY.md): Artefaktvertrag, Manifest, SHA-256-Prüfung und Build-Attestierung
- [OSCAL-Validierung](docs/OSCAL_VALIDATION.md): fail-closed Prüfkette für OSCAL-Dokumente
- [OSCAL-Versionsmatrix](docs/OSCAL_VERSION_MATRIX.md): unterstützte OSCAL-Versionen und gepinnte Schemas
- [OSCAL-Round-trip](docs/OSCAL_ROUND_TRIP.md): No-op-Round-trip-Harnisch je OSCAL-Modell
- [Filterung](docs/FILTERING.md): Filterdimensionen, URL-Parameter und Sortierung
- [Vokabulare](docs/VOCABULARY.md): Namespace-Modell der BSI-Vokabulare
- [Persistenz](docs/PERSISTENCE.md) beschreibt den Vertrag für lokal gespeicherte Dokumente.
- [Projekteigene OSCAL-Properties](docs/PROJECT_PROPS.md)
- [Review-Regeln](docs/REVIEW_INVARIANTS.md): verbindlicher Reviewvertrag des Repositorys

## Haftungsausschluss

Dieses Projekt ist ein inoffizielles Community-Werkzeug. Es ersetzt weder eine offizielle Quelle noch eine Rechts- oder Sicherheitsberatung. Für verbindliche Auskünfte nutze bitte die originalen Veröffentlichungen des BSI. Die Bereitstellung erfolgt ohne Gewähr auf Vollständigkeit oder Richtigkeit.

## Lizenz

- **App-Code:** [GNU Affero General Public License v3.0 (or later)](LICENSE), © 2026 Deniz Furater. Wer den Code weitergibt oder als Netzwerkdienst anbietet, muss den vollständigen Quellcode einschließlich eigener Änderungen unter der AGPL verfügbar machen. Drittkomponenten behalten ihre eigenen Lizenzen (siehe `NOTICE` und die Seite „Lizenzen“ der App).
- **Katalogdaten:** [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.de), Urheber: [BSI-Bund/Stand-der-Technik-Bibliothek](https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek). Die Katalogdaten sind nicht Teil dieses Repositorys und fallen nicht unter die AGPL des App-Codes.
