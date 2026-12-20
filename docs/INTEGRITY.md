# Integritätsprüfung — Grundschutz++ Navigator

SHA-256-Verifikation der ausgelieferten Artefakte, Provenance-Metadaten (Manifest v2) und Build-Provenance (SLSA).

## Überblick

1. **Build-Zeit**: `npm run fetch-catalog` berechnet je Artefakt SHA-256, Größe, Git-Blob-SHA und Commit-Bindung und schreibt sie in Metadaten (`scripts/fetch-catalog.mjs`).
2. **Laufzeit**: `src/domain/integrity.ts` berechnet den Hash erneut und vergleicht ihn mit dem gespeicherten Wert.
3. **UI**: Das Ergebnis steht auf `/about` (`src/features/pages/AboutPage.tsx`).

Die Prüfung erkennt Inkonsistenzen zwischen Artefakt und mitgelieferten Metadaten (beschädigte oder unvollständige Deployments). Sie ist kein unabhängiger Herkunftsnachweis: Den liefert die extern bei GitHub gespeicherte Artifact Attestation (siehe [SLSA Provenance](#slsa-provenance)). Die Upstream-Authentizität ist zur Fetch-Zeit über Snapshot-Pinning und die Upstream-Allowlist verankert.

### Schemas: Bauzeit statt Laufzeit

Die gepinnten NIST-JSON-Schemas unter `schemas/oscal/` gehören **nicht** zu diesem Laufzeitmechanismus:

| | `public/data/`-Artefakte | `schemas/oscal/`-Schemas |
| --- | --- | --- |
| Auslieferung | zur Laufzeit über `fetch` nachgeladen | zur Bauzeit in je eigene Chunks gebaut; der Chunk der ausgewählten Zelle wird zur Laufzeit als Modul derselben Origin nachgeladen |
| Bytes beim Prüfen | exakt die Bytes der Quelldatei | vom Bundler transformiert |
| Prüfort | `src/domain/integrity.ts`, im Browser | `npm run verify-oscal-schemas`, in CI |

Ein im selben Bundle mitgelieferter Sollhash bewiese nichts: Wer die Schemabytes ändern kann, ändert den Sollwert gleich mit. Die Integritätszusage trägt deshalb `npm run verify-oscal-schemas` in CI — netzfrei, gegen SHA-256, `$id` und die draft-07-Zusage aus `src/domain/oscalVersionMatrix.mjs`, mit Ablehnung jeder Datei ohne Pin. Details in [OSCAL_VERSION_MATRIX.md](./OSCAL_VERSION_MATRIX.md#schema-provenienz).

**Hashgegenstand ist die ausgelieferte Datei, nicht das Parse-Ergebnis.** Der Hash läuft über den rohen `ArrayBuffer` von `catalog.json` beziehungsweise `vocabularies.json` — vor jeder Interpretation. Ein rekonstruiertes `JSON.stringify(source)` wäre schon durch Formatierung nicht byteidentisch zur Quelldatei und taugt nicht als Hashbasis.

## Build-Zeitpunkt (scripts/fetch-catalog.mjs)

`npm run fetch-catalog` startet `scripts/fetch-catalog.mjs`. Das Skript ruft die Upstream-Daten ab, validiert den vollständigen Output-Vertrag und schreibt ausschließlich die aus dem Quellregister abgeleiteten Dateien nach `public/data/`.

### Artefaktvertrag je Katalog

Die Ausgabemenge wird aus dem Register abgeleitet (`listCatalogArtifactFileNames` in `src/domain/sourceRegistry.mjs`, `listOutputArtifactFileNames` in `scripts/fetch-catalog.mjs`):

| Registereintrag | Datenartefakt | Metadatenartefakt |
| --- | --- | --- |
| Einstiegskatalog (`entryCatalog: true`) | `catalog.json` | `catalog-metadata.json` |
| jeder weitere `supported`-Katalog | `catalog-<catalogKey>.json` | `catalog-<catalogKey>-metadata.json` |

Der Einstiegskatalog trägt die Dateinamen ohne Katalogschlüssel, auf denen Deploy- und Cache-Vertrag aufsetzen. Genau ein `supported`-Katalog trägt `entryCatalog: true`; ein Register ohne ausgelieferten Katalog oder ohne genau einen Einstieg schlägt beim Import fail-closed fehl.

Der aktuelle Registerstand liefert vier Kataloge: `catalog-gspp` als Einstieg sowie `catalog-lieferkette`, `catalog-diva` und `catalog-wlan-gastnetze` als bedarfsgerecht geladene Sekundärkataloge. `catalog-wlan` ist als `draft` registriert und wird nicht ausgeliefert. Dazu kommen die beiden generierten Sammelartefakte:

- `vocabularies.json` — offizielle BSI-Vokabulare (aus CSV konvertiert)
- `upstream-sources-metadata.json` — Vokabular-Provenance + Upstream-Manifest + rein lesende Katalog-Lineage

Bei genau einem ausgelieferten Katalog ist die Ausgabemenge `catalog.json`, `catalog-metadata.json`, `vocabularies.json`, `upstream-sources-metadata.json`. Eine Ausgabedatei, die sich nicht aus dem Register ableiten lässt, lehnt `writeArtifacts` ab.

### Fetch-Vertrag

1. **Quellregister als Vertrag**: `src/domain/sourceRegistry.mjs` ist die einzige Ingestion-Quelle für Schlüssel, Pfade, erwartete OSCAL-Root-Typen, Katalogschlüssel und Lifecycle der Produktartefakte sowie für den Profilpfad je ausgeliefertem Katalog (`profileUpstreamPath`). Pfade und erwartete OSCAL-Versionen gelten je BSI-Snapshot: `resolveSourceRegistry(snapshotSha)` wählt für die aufgelöste Snapshot-SHA genau eine Registervariante, und Fetch, Sync-Guard, Upstream-Prüfung und Profilkorpus nutzen dieselbe. Jede weitere `.json`-Datei unter `MONITORED_UPSTREAM_ROOTS` des gepinnten Trees ist ein Begleitartefakt (`scripts/companion-artifacts.mjs`). `scripts/security-guards.mjs` lässt Produktpfade, materialisierte Vokabularpfade und Begleitpfade aus dem gepinnten Tree zu und begrenzt zusätzlich Repository, Hosts, Pfade und Refs.
2. **Snapshot-Pinning**: `BSI_SNAPSHOT_SHA` muss die vollständige Commit-SHA des BSI-Datenstands oder ausdrücklich `latest` enthalten. `latest` verwendet nur der Catalog-Sync zur Erkennung eines neuen Datenstands. Andere Werte werden abgelehnt.
3. **Vollständiger Tree vor Blob-Abruf**: Der rekursive GitHub-Tree der überwachten Wurzeln muss vollständig sein und darf weder Symlinks noch andere nicht reguläre Dateien enthalten; als reguläre Datei gilt ein `blob` mit Modus `100644` oder `100755`. Erst danach werden Produkt-, Vokabular- und Begleitpfade materialisiert. Fehlt ein Produktartefakt oder ein registriertes Profil im Tree, bricht der Fetch ab.
4. **Lifecycle-getrennte Verarbeitung**: Produktartefakte werden gegen Root-Typ und registrierte `oscalVersion` geprüft; eine Abweichung bricht den Fetch ab. Ein Begleitartefakt erhält `lifecycle: 'preview'`, wenn es genau eine bekannte OSCAL-Wurzel trägt, seine `metadata.oscal-version` eine Zelle der Versionsmatrix bindet und in `resolveCompanionOscalVersions(snapshotSha)` für den Snapshot enthalten ist und es das gepinnte JSON-Schema (Ajv, Schemabytes gegen den Matrix-Hash geprüft) erfüllt, sonst `blocked-by-upstream`; der Fetch läuft in beiden Fällen weiter. Sein `artifactKey` stammt aus dem getrackten `upstream-manifest.json`, wenn der Pfad dort steht, sonst aus `deriveCompanionArtifactKey`; eine Schlüsselkollision bricht den Fetch ab. Nur `supported`-Artefakte werden als App-Daten ausgeliefert; die Namespace-Collection materialisiert alle regulären `.csv`-Dateien direkt aus ihrem registrierten Verzeichnis.
5. **Katalog-Lineage**: Für jeden ausgelieferten Katalog mit `profileUpstreamPath` muss das Profil die Begleitprüfung als `preview` bestehen, sonst bricht der Fetch ab. `catalogLineage.mjs` folgt dann der Kante `profile.import.href` (Fragment) → genau eine `back-matter.resource` → `rlinks.href` oder direkt einem relativen `profile.import.href`. Ein relativer `rlinks.href` oder Import-href wird relativ zum Profilpfad zu einem Repository-Pfad normalisiert (`resolveRelativeRepoPath`) und belegt eine Quelle nur, wenn er unter `MONITORED_UPSTREAM_ROOTS` liegt und auf einen gültigen Katalog desselben gepinnten Trees zeigt. Absolute URLs, fehlende oder mehrdeutige Ressourcen und nicht auflösbare Pfade bleiben benannte, nicht vollständige Zustände; aufgelöst wird nie über Netzwerk oder Dateisystem. Nur die serialisierte Projektion steht im Sidecar; die Quellkatalog-Bytes werden nicht ausgeliefert.
6. **Abruf über erlaubte GitHub-Endpunkte** mit Retry bei transienten Fehlern — Transportfehler und HTTP 500–599, höchstens zwei Wiederholungen nach 1 s und 3 s, über denselben Helfer `scripts/transientRetry.mjs` wie der go-oscal-Korpuslauf; optional authentifiziert über `GH_TOKEN`/`GITHUB_TOKEN`.
7. **Integritätsdaten**: SHA-256, Dateigröße, Git-Blob-SHA und Commit-Informationen werden je ausgeliefertem Artefakt erfasst. Jeder ausgelieferte Katalog erhält eigene Werte samt seiner deklarierten `metadata.oscal-version`; eine gemeinsame Versionsannahme über mehrere Kataloge gibt es nicht. Das Manifest v2 enthält zusätzlich für jede materialisierte Produkt-, Vokabular- und Begleitdatei Root-Typ und Lifecycle.

## Manifest v2

Das Manifest wird von `scripts/upstream-artifacts.mjs` gebaut und von `validateManifestV2Shape` strikt geprüft. Top-Level-Felder (exakt diese fünf):

- `schemaVersion`: `2`
- `repository`: kanonische HTTPS-GitHub-URL (`normalizeRepositoryUrl` lehnt alles andere ab)
- `snapshotCommitSha`: 40-stellige kleingeschriebene Git-SHA
- `files`: nicht-leeres Array in kanonischer Pfadordnung
- `signatureSha256`: kleingeschriebener SHA-256-Hexwert

**`snapshotCommitSha` ist Bestandteil der Manifest-Signatur.** `signatureSha256` ist der SHA-256 über das JSON des kanonischen Payloads `{ schemaVersion, repository, snapshotCommitSha, files }` (`buildSignaturePayload`, `computeManifestSignature`). Jede Änderung — einschließlich einer Lifecycle-Promotion — ändert die Signatur; eine Abweichung schlägt mit `Manifest signatureSha256 does not match the canonical payload` fail-closed fehl.

Jeder Dateieintrag trägt exakt diese sechs Felder:

- `artifactKey` (Register-Grammatik: kleingeschriebener ASCII-Anfangsbuchstabe, danach Kleinbuchstaben, Ziffern, Bindestriche, alphanumerisches Ende)
- `rootType` (bei Produktartefakten aus dem Register, bei Begleitartefakten aus dem Dokument; `unknown`, wenn das Dokument keine eindeutige OSCAL-Wurzel trägt)
- `lifecycle` (`supported`, `preview`, `draft` oder `blocked-by-upstream`)
- `path` (sicherer Repo-Pfad, kein Traversal)
- `gitBlobSha` (40-stellige Git-SHA)
- `contentSha256` (64-stelliger SHA-256)

Unbekannter Lifecycle, Doppelpfade, nicht-kanonische Dateireihenfolge oder Repository-URL, Zusatzfelder und jede Signaturabweichung werden abgelehnt.

Das Manifest v2 ist zugleich die Signatur-Basis für den `update-catalog`-Workflow (`scripts/sync-upstream-manifest.mjs` liest `metadata.manifest`). Die Upstream-Integrität bleibt zur Fetch-Zeit verankert: gepinnter Snapshot-Commit, Registry-Vertrag, Git-Blob-SHAs, Content-Hashes und Manifest-Signatur in `upstream-manifest.json`.

## Lokale Snapshot-Freshness

`public/data/` ist gitignoriert und kann nach einem Pull zu einem anderen Snapshot gehören als das eingecheckte `upstream-manifest.json`. `scripts/check-catalog-freshness.mjs` vergleicht die kanonische `signatureSha256` des eingecheckten Manifests mit dem in `public/data/upstream-sources-metadata.json` eingebetteten Manifest. Damit wird auch ein geänderter Registry-Vertrag bei unverändertem Upstream-Commit erkannt.

Mögliche Zustände sind `fresh`, `stale`, `missing` und `malformed` — getrennt für das eingecheckte Manifest und die lokalen Metadaten. Jeder nicht frische Zustand bricht Tests über das `globalSetup` in `vite.config.ts` mit erwarteter und gefundener 12-Zeichen-SHA ab. Beim lokalen Dev-Server warnt stattdessen das serve-beschränkte Vite-Plugin `catalog-freshness-diagnostic` im Terminal. Reparatur in beiden Fällen:

```bash
npm run setup
```

CI setzt `BSI_SNAPSHOT_SHA` aus dem eingecheckten Manifest; die erzeugten Metadaten tragen dieselbe Signatur und lösen keinen Freshness-Fehler aus.

## Semantisches Control-Identitätsdelta

Bei einem Snapshot-Wechsel ergänzt `scripts/sync-upstream-manifest.mjs` das Datei-Delta um einen semantischen Vergleich aller Manifest-Einträge mit `rootType: catalog` — unabhängig vom Lifecycle. Beide Katalogfassungen werden über ihre im jeweiligen Manifest gebundenen Git-Blob-SHAs geladen; SHA-1 im Git-Blob-Format und SHA-256-Inhaltshash müssen zum Manifest passen.

`scripts/control-identity-delta.mjs` klassifiziert anhand der kataloginternen `alt-identifier`-Identität: `added`, `removed`, `moved` (gleicher `alt-identifier`, andere Control-ID), `id-rebound` (wiederverwendete Control-ID für eine neue Identität), `identifier-changed` (gleicher Titel, verschiedene `alt-identifier`) und `ambiguous` (insbesondere doppelte `alt-identifier` oder nicht eindeutige Titelkandidaten; Titelgleichheit ist nur nicht-kryptographische Evidenz, mehrdeutige Kandidaten werden nicht geraten).

Der Befund steht maschinenlesbar in `public/data/control-identity-delta.json` (gitignoriert; je Eintrag Artefaktschlüssel, beide Snapshot-SHAs, alte und neue Control-ID, alte und neue `alt-identifier`, Titel, Klassifikation); der Sync-PR erhält eine Zusammenfassung mit Control-Zahlen und Klassifikationssummen je Katalog. Der Vergleich ist diagnostisch: Fehler bei Blob-Abruf, Hashprüfung, Parse oder Schreiben ändern weder die `changed`-Entscheidung noch die Manifest-Aktualisierung noch den Exit-Code. Die Manifest-, Tree- und Catalog-Sync-Guards bleiben unberührt.

## Provenance-Metadaten (catalog-metadata.json)

Beispiel; alle Werte Platzhalter:

```json
{
  "artifactKey": "catalog-gspp",
  "title": "Anwenderkatalog Grundschutz++",
  "source": {
    "repository": "https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek",
    "file": "control_layer/Grundschutz++/Grundschutz++-resolved_catalog.json",
    "commit_sha": "<snapshot-commit-sha>",
    "commit_date": "<snapshot-commit-date>",
    "git_blob_sha": "<git-blob-sha>",
    "upstream_sha256": "<sha256>",
    "upstream_size_bytes": "<anzahl>"
  },
  "integrity": {
    "sha256": "<sha256>",
    "size_bytes": "<anzahl>",
    "fetched_at": "<fetch-timestamp>"
  },
  "build": {
    "workflow_run_id": "…",
    "workflow_run_url": "…",
    "runner_environment": "…"
  }
}
```

`title` übernimmt den String aus `catalog.metadata.title` des ausgelieferten Upstream-Dokuments unverändert, einschließlich Leerzeichen. Ein fehlender, leerer (`length === 0`) oder nicht als String vorliegender Titel bricht den Fetch vor der Auslieferung mit dem `artifactKey` ab. Die Katalogbytes werden dabei nicht verändert.

Das Laufzeit-Katalogverzeichnis lädt ausschließlich die Metadaten aller unterstützten Kataloge und veröffentlicht jeden beantworteten Eintrag unabhängig, ohne auf die übrigen Anfragen zu warten. Bis zum Laden sowie bei fehlenden, nicht lesbaren oder ungültigen Titel-Metadaten zeigt der jeweilige Eintrag seinen `catalogKey`. Der Metadatentyp erlaubt deshalb Einträge ohne `title`. Für den aktiven geladenen Katalog ist der Dokumenttitel maßgeblich. Ein Titel im Verzeichnis ist kein Integritäts- oder Herkunftsnachweis. Verzeichnis und Integritätsprüfung teilen je Metadaten-URL nur eine gerade laufende Anfrage, kein aufbewahrtes Ergebnis, und nur in eine Richtung: Das Verzeichnis übernimmt eine laufende Anfrage der Prüfung, die Prüfung fragt ihre Metadaten immer selbst zusammen mit dem Puffer an, auch wenn für das Verzeichnis gerade eine Anfrage läuft. Die Prüfung vergleicht den Katalogpuffer mit den Metadaten genau dieses Katalogs, die zusammen mit dem Puffer geladen wurden; fehlende Metadaten oder ein abweichender Hash stufen auf `class-1-unverified-public` herab.

## Laufzeit-Prüfung (src/domain/integrity.ts)

### SHA-256 Berechnung mit Web Crypto API

```typescript
export async function computeSHA256(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
```

### Artefakt-Verifikation

Eine gemeinsame Funktion prüft Katalog und Vokabulare über die Union `CatalogProvenance | VocabularyProvenance`:

```typescript
export async function verifyArtifactIntegrity(
  artifactBuffer: ArrayBuffer,
  metadata: IntegrityMetadata,
): Promise<VerificationResult> {
  const computedHash = await computeSHA256(artifactBuffer);
  const sourceCommit =
    'commit_sha' in metadata.source
      ? metadata.source.commit_sha
      : metadata.source.snapshotCommitSha;

  return {
    valid: computedHash === metadata.integrity.sha256,
    computedHash,
    expectedHash: metadata.integrity.sha256,
    sourceCommit,
    fetchedAt: metadata.integrity.fetched_at,
  };
}
```

### Zeitlimit je Artefakt-Fetch

```typescript
export const ARTIFACT_FETCH_TIMEOUT_MS = 60_000;
```

Das Limit gilt für Antwort und Body-Lesen jedes Artefakt-Fetch. Ohne Limit hielte ein hängender Request den Ladepfad dauerhaft im Ladezustand, weil kein `catch`-Zweig je erreicht würde. Umgesetzt mit `AbortController` + `setTimeout` (nicht `AbortSignal.timeout()`, das sich unter Vitest-Fake-Timern nicht vorspulen lässt); der Timer wird in einem `finally` aufgeräumt.

### Provenance- und Buffer-Abruf

`fetchProvenance` und `fetchVocabularyProvenance` laden die jeweilige Metadatendatei über `fetchJsonDocument` (Default-Timeout `ARTIFACT_FETCH_TIMEOUT_MS`; Fehlertext `Failed to load {label}: {status} {statusText}`). `fetchCatalogBuffer` lädt eine Katalogdatei als `ArrayBuffer` (Fehlertext `Failed to load catalog: …`). `fetchCatalogWithBuffer` liefert zusätzlich den UTF-8-Text; es versorgt die Vokabular-Registry, während der Katalogpfad den Buffer an den Parser-Worker übergibt und erst dort dekodiert.

`fetchProvenance` und `fetchJsonDocument` nehmen zusätzlich ein optionales `AbortSignal` des Aufrufers an. Es wird samt Abbruchgrund an den bestehenden Timeout-Controller weitergegeben und beendet auch ein noch laufendes Body-Lesen. Der Listener am externen Signal und der Timeout-Timer werden nach Abschluss oder Fehler entfernt.

## CatalogContext Integration

`src/state/catalogArtifacts.ts` lädt genau einen Katalog gegen **seine eigenen** Metadaten (`loadCatalogArtifacts`): Katalogbuffer und Metadaten gemeinsam anfragen (Metadaten über die übergebene Anfragefunktion, im Provider `start` aus `createProvenanceRequests()`, das immer neu anfragt und die Anfrage dem Verzeichnis zum Mitlesen anbietet, sonst `fetchProvenance`), dann `verifyArtifactIntegrity` in einem `try/catch` — fehlen die Metadaten, protokolliert die App eine Konsolenwarnung und überspringt die Prüfung. Erst danach wird der Buffer ohne Kopie (Transferable) an den Modul-Worker übergeben; das Dokument trägt die Vertrauensklasse aus dem Prüfergebnis (`class-1-verified-public` nur bei bestandener Prüfung, sonst `class-1-unverified-public`). Die Reihenfolge ist tragend: Ohne sie behauptete das Dokument „verifiziert", bevor geprüft wurde.

`src/state/CatalogContext.tsx` startet Einstiegskatalog und Vokabulare gemeinsam (Startlatenz). Die Vokabulare laufen über `fetchCatalogWithBuffer` + `buildVocabularyRegistry`; die Anfrage ihrer Provenance (`fetchVocabularyProvenance`) startet zusammen mit den Vokabularbytes, ausgewertet und gegen denselben Buffer verifiziert wird sie in einem eigenen `try/catch` mit Konsolenwarnung. Fehlt `catalog.json`, ist das ein harter Ladefehler des Einstiegskatalogs; fehlt nur `vocabularies.json`, läuft die App ohne Vokabular-Registry weiter. Ein `cancelled`-Flag verhindert State-Updates nach Unmount; ein Auffangnetz um den gesamten eager Ladepfad führt jeden Wurf in einen sichtbaren Ladefehler statt in einen hängenden Ladezustand.

Jeder optionale Fetch (`vocabularies.json`, beide Provenance-Dateien) ist einzeln auf `ARTIFACT_FETCH_TIMEOUT_MS` begrenzt; ein Timeout wirkt wie ein 404 — das betroffene Feld bleibt `null`. Ein Timeout von `catalog.json` selbst führt über den äußeren `catch` in den Fehlerzustand.

Schlägt der Katalog-Fetch einschließlich Body-Lesen fehl, beendet `loadCatalogArtifacts` seine parallel gestartete Metadatenanfrage über einen eigenen Controller und wirft den ursprünglichen Katalogfehler weiter. Erkennt der Ladepfad nach dem Bytes-Abruf einen Abbruch durch den Aufrufer, beendet er die Metadatenanfrage ebenfalls und liefert `null`. Ein Verzeichnis, das dieselbe Anfrage mitliest, erhält deren Ablehnung und verwendet den Schlüssel-Fallback. Eine ältere, separat gestartete Verzeichnisanfrage wird nicht abgebrochen; nach Abschluss oder Ablehnung der aktuellen Anfrage fragt ein späteres `join` neu an.

### Mehrere Kataloge — Isolation der Prüfung

Der Kontext hält eine Katalogsammlung (`catalogs: ReadonlyMap<CatalogKey, LoadedCatalogState>`). Der Einstiegskatalog wird eager geladen; jeder weitere erst bei Auswahl über `selectCatalog(catalogKey)` oder auf Anforderung über `requestCatalog(catalogKey)`. Jeder Katalog durchläuft `verifyArtifactIntegrity` gegen seine eigenen Metadaten; Provenance, Verifikationsergebnis, Vertrauensklasse und Fehlerzustand hängen am einzelnen Katalog:

- Ein Katalog mit abweichendem Hash oder fehlenden Metadaten trägt `class-1-unverified-public` und bleibt sichtbar.
- Kein anderer geladener Katalog verliert dadurch seine Vertrauensklasse; kein Katalog wird still als verifiziert dargestellt.
- Ein fehlender oder beschädigter Katalog erzeugt einen Fehlerzustand für genau diesen Katalog; die übrigen bleiben nutzbar.
- `retryCatalog(catalogKey)` setzt den Fehler des betroffenen Katalogs zurück und startet genau einen neuen Request, auch für den Einstiegskatalog. Während eines laufenden Requests bleibt der Aufruf wirkungslos.

Die Projektionen `catalog`, `provenance`, `verification`, `loading` und `error` aus `useCatalog()` beziehen sich auf den per Route aktiven Katalog.

## VerificationResult Typ

```typescript
interface VerificationResult {
  valid: boolean;
  computedHash: string;
  expectedHash: string;
  sourceCommit: string;
  fetchedAt: string;
}
```

## UI-Anzeige

Provenance und Verifikationsergebnis stehen auf **„Über das Projekt"** (`/about`) — jeweils für den Katalog und für die Vokabulare: Erfolgs-Banner bei gültiger, Warn-Banner bei ungültiger Prüfung. Dazu Quell-Repository, Commit-SHA (12-stellig, mit Link auf den Upstream-Stand) und Abrufzeitpunkt; für die Vokabulare Abrufzeitpunkt, Anzahl der Namespace-Dateien und Snapshot-Commit. Fehlen die Metadaten, erscheint für dieses Artefakt kein Block. „Verifikation ausstehend…" steht nur, wenn Provenance vorhanden ist, das Prüfergebnis aber noch nicht vorliegt.

Für den Grundschutz++-Katalog zeigt die Fläche zusätzlich die OSCAL-Ableitungsmarker (`resolution-tool`, `link[@rel='source-profile']`), die profilbasierte Dokumentkette aus dem Sidecar und die Projekt-Build-Provenienz. Die Ansicht trifft keine Control-genaue Herkunftsaussage. `back-matter.resource.rlinks.hashes` beschreibt referenzierte Ressourcen; einen Hash eines Dokuments über sich selbst kennt OSCAL nicht.

Die unbekannt typisierten Sidecar-Lineages werden vor der Anzeige durch `resolveActiveCatalogLineage` in `src/domain/catalogLineageValidation.ts` geprüft. Genau ein strukturell gültiger Eintrag für den aktiven Katalog wird übernommen; andere Katalogeinträge bleiben bei dessen Auswahl unberücksichtigt. Fehlen die Lineage-Daten oder ein passender Eintrag, bleibt die Lineage-Anzeige aus. Ein vorhandener Wert außerhalb eines Arrays, doppelte aktive Einträge oder ein ungültiger aktiver Eintrag führen zur Diagnose „Quellkatalog-Lineage nicht verfügbar“.

Die Prüfung ist rein lesend und kontrolliert Dokumentfelder, bekannte Importzustände, nullable Referenzfelder und die Zustandsregeln für Quelle und Index: `complete` benötigt ein gültiges Quelldokument, andere Zustände erfordern `source: null`; jeder Zustand erfordert als `index` einen nichtnegativen sicheren Integer. Diese Strukturprüfung ist weder OSCAL-Schemavalidierung noch ein zusätzlicher Herkunftsnachweis; sie löst keine Quellen auf und verändert die Build-Projektion nicht.

## Vocabulary Integrity

Das Vokabular-Artefakt `vocabularies.json` durchläuft dieselbe `verifyArtifactIntegrity`-Funktion; seine Metadaten stehen in `upstream-sources-metadata.json`. Darin umfasst `manifest` alle materialisierten Produkt-, Vokabular- und Begleitartefakte; das Top-Level-Feld `files` enthält ausschließlich die Datei-Provenance der ausgelieferten Namespace-CSVs (`namespace`, `path`, `fileName`, `routeId`, `gitBlobSha`, `sha256`, `sizeBytes`). `dataQualityFindings` hält nicht blockierende fachliche Befunde fest. `taxonomyCoverage.topics` und `.practices` messen die UUID-Deckung zwischen Katalog und CSVs einschließlich Orphan- und Duplikat-Zählern; `scripts/taxonomy-coverage.mjs` duldet Abweichungen nur für namentlich geführte UUIDs: `TOLERATED_ORPHAN_PRACTICE_UUIDS` enthält die drei Zeilen `EXMP`, `RBU` und `RUDK` aus `practices.csv` ohne Gruppe im Grundschutz++-Katalog, `TOLERATED_UNMATCHED_TOPIC_UUIDS` 19 Themengruppen ohne Zeile in `topics.csv`. Geduldete Einträge zählen in `toleratedOrphanCsvEntryCount` und `toleratedUnmatchedCatalogTopicCount`, nicht in `orphanCsvEntryCount` und `unmatchedCatalogTopicCount`. Diese beiden Zähler müssen 0 sein; jede nicht geduldete Abweichung sowie fehlende oder doppelte Topic-/Practice-UUIDs blockieren Fetch und Catalog-Sync.

Beispiel (Werte Platzhalter; gezeigt sind nur die Produkteinträge des Manifests):

```json
{
  "artifactKey": "namespaces-bsi",
  "source": {
    "repository": "https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek",
    "catalogPath": "control_layer/Grundschutz++/Grundschutz++-resolved_catalog.json",
    "snapshotCommitSha": "<snapshot-commit-sha>",
    "snapshotCommitDate": "<snapshot-commit-date>"
  },
  "manifest": {
    "schemaVersion": 2,
    "repository": "https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek",
    "snapshotCommitSha": "<snapshot-commit-sha>",
    "files": [
      {
        "artifactKey": "catalog-gspp",
        "rootType": "catalog",
        "lifecycle": "supported",
        "path": "control_layer/Grundschutz++/Grundschutz++-resolved_catalog.json",
        "gitBlobSha": "<git-blob-sha>",
        "contentSha256": "<sha256>"
      },
      {
        "artifactKey": "catalog-lieferkette",
        "rootType": "catalog",
        "lifecycle": "supported",
        "path": "control_layer/Lieferkettensicherheit/Lieferkettensicherheit-resolved_catalog.json",
        "gitBlobSha": "<git-blob-sha>",
        "contentSha256": "<sha256>"
      },
      {
        "artifactKey": "catalog-diva",
        "rootType": "catalog",
        "lifecycle": "supported",
        "path": "control_layer/DIVA/DIVA-resolved_catalog.json",
        "gitBlobSha": "<git-blob-sha>",
        "contentSha256": "<sha256>"
      },
      {
        "artifactKey": "catalog-wlan-gastnetze",
        "rootType": "catalog",
        "lifecycle": "supported",
        "path": "control_layer/WLAN-Personal-und-Gastnetze/WLAN-Personal-und-Gastnetze-resolved_catalog.json",
        "gitBlobSha": "<git-blob-sha>",
        "contentSha256": "<sha256>"
      },
      {
        "artifactKey": "catalog-wlan",
        "rootType": "catalog",
        "lifecycle": "draft",
        "path": "control_layer/WLAN-Enterprise/WLAN-Enterprise-resolved_catalog.json",
        "gitBlobSha": "<git-blob-sha>",
        "contentSha256": "<sha256>"
      }
    ],
    "signatureSha256": "<sha256>"
  },
  "catalogLineages": [
    {
      "catalogKey": "gspp",
      "profile": { "artifactKey": "<artifact-key>", "documentUuid": "<uuid>" },
      "imports": [
        {
          "state": "complete",
          "importHref": "#<resource-uuid>",
          "rlinkHref": "../catalogs/...",
          "source": { "artifactKey": "<artifact-key>" }
        }
      ]
    }
  ],
  "files": [
    {
      "namespace": "https://github.com/…/tree/main/documentation/namespaces/modal_verbs.csv",
      "path": "documentation/namespaces/modal_verbs.csv",
      "fileName": "modal_verbs.csv",
      "routeId": "documentation-namespaces-modal-verbs",
      "gitBlobSha": "<git-blob-sha>",
      "sha256": "<sha256>",
      "sizeBytes": "<anzahl>"
    }
  ],
  "dataQualityFindings": [],
  "taxonomyCoverage": {
    "topics": "<Deckungszähler Katalog ↔ topics.csv>",
    "practices": "<Deckungszähler Katalog ↔ practices.csv>"
  },
  "integrity": {
    "sha256": "<sha256>",
    "size_bytes": "<anzahl>",
    "fetched_at": "<fetch-timestamp>"
  },
  "build": {
    "workflow_run_id": "…",
    "workflow_run_url": "…",
    "runner_environment": "…"
  }
}
```

`integrity.sha256` ist der SHA-256 über das generierte `vocabularies.json`-Artefakt; der Laufzeit-Abgleich (`vocabularyVerification`) funktioniert identisch zur Katalog-Prüfung und erscheint auf `/about`.

## Typen (src/domain/models.ts)

```typescript
interface ArtifactIntegrity {
  sha256: string;
  size_bytes: number;
  fetched_at: string;
}

interface ArtifactBuildInfo {
  workflow_run_id: string;
  workflow_run_url: string | null;
  runner_environment: string;
}

interface UpstreamManifestFile {
  artifactKey: string;
  rootType: ManifestRootType;
  lifecycle: ArtifactLifecycle;
  path: string;
  gitBlobSha: string;
  contentSha256: string;
}

interface UpstreamManifest {
  schemaVersion: 2;
  repository: string;
  snapshotCommitSha: string;
  files: UpstreamManifestFile[];
  signatureSha256: string;
}

interface CatalogProvenance {
  title?: string;
  artifactKey?: string;
  source: {
    repository: string;
    file: string;
    commit_sha: string;
    commit_date?: string;
    git_blob_sha: string;
    upstream_sha256?: string;
    upstream_size_bytes?: number;
  };
  integrity: ArtifactIntegrity;
  build: ArtifactBuildInfo;
}

interface VocabularyFileProvenance {
  namespace: string;
  path: string;
  fileName: string;
  routeId: string;
  gitBlobSha: string;
  sha256: string;
  sizeBytes: number;
}

interface VocabularyProvenance {
  artifactKey?: string;
  source: {
    repository: string;
    catalogPath: string;
    snapshotCommitSha: string;
    snapshotCommitDate?: string;
  };
  manifest: UpstreamManifest;
  catalogLineages?: readonly CatalogLineageProjection[];
  files: VocabularyFileProvenance[];
  dataQualityFindings?: string[];
  taxonomyCoverage?: {
    topics: TopicVocabularyCoverage | null;
    practices: PracticeVocabularyIntegrity | null;
  };
  integrity: ArtifactIntegrity;
  build: ArtifactBuildInfo;
}
```

Die Coverage-Interfaces (`TopicVocabularyCoverage`, `PracticeVocabularyIntegrity` in `src/domain/models.ts`) führen je Seite Katalog-, CSV- und Deckungszähler sowie Orphan-, Duplikat- und Toleranzlisten; maßgeblich für die Guard-Aussage ist der Abschnitt [Vocabulary Integrity](#vocabulary-integrity).

## Ausnahmen

Fehlen zu einem vorhandenen Datenartefakt nur die Metadaten (lokale Entwicklung ohne Fetch, Abruf-Fehler), bleibt das Artefakt nutzbar: Provenance und Verifikation bleiben `null`, die App protokolliert eine Konsolenwarnung und überspringt die Prüfung. Für dieses Artefakt erscheint kein Provenance-/Verifikationsblock.

Dagegen bleibt ein fehlendes oder nicht parsebares `catalog.json` ein harter Ladefehler für den Einstiegskatalog. Ein fehlendes `vocabularies.json` ist optional und führt zu einer App ohne Vokabular-Registry. Fehlt ein **weiterer** Katalog, bleibt der Fehler auf diesen Katalog beschränkt.

## Referenzbefunde und ihre Allowlist

Die Referenzprüfung (Stufe 5 des [Validierungsvertrags](OSCAL_VALIDATION.md#stufe-5--referenzgraph)) ist von der Hashprüfung getrennt: SHA-256 belegt, dass ein ausgeliefertes Artefakt seinen Build-Metadaten entspricht; der Referenzgraph prüft, ob die Verweise zwischen Artefakten tragen. Keine der beiden Prüfungen ist allein ein Herkunfts-, Vertrauens- oder Compliance-Nachweis. Stufe 5 läuft nur über Artefakte, die Stufe 3 bestanden haben.

### Blockierend und nicht blockierend

Ein Referenzfehler an einem `supported`-Artefakt lässt `npm run verify-upstream-oscal` fehlschlagen. Befunde an `preview`, `draft` und `blocked-by-upstream` erscheinen in der CI-Zusammenfassung und im maschinenlesbaren Bericht, blockieren aber nicht. Ein Artefakt außerhalb von `supported` wird in keiner Ausgabe als abschließend bewertet dargestellt, auch nicht bei null Befunden. Ein Befund, dessen Artefaktschlüssel keinem bekannten Lifecycle zugeordnet werden kann, gilt fail-closed als blockierend.

### Allowlist mit Auslaufregel

Ein bewusst akzeptierter Befund steht in `REFERENCE_GRAPH_ALLOWLIST` in [`verify-upstream-oscal.mjs`](../scripts/verify-upstream-oscal.mjs):

```js
{
  signature: 'reference-graph@1|OSCAL_GRAPH_TARGET_NOT_FOUND|/catalog/groups/0/controls/1/links/0/href',
  snapshotCommitSha: '8213e3a087976f0ba8019f2ef081924d9ce49666',
  reason: 'Upstream gemeldet unter <Issue-Link>',
}
```

Der Matchschlüssel ist die Diagnosesignatur (`name@version|code|path`) **und** der Snapshot-Commit — nicht der Artefaktschlüssel. **Ein Eintrag läuft aus, statt zu wandern:** Ändert sich Snapshot oder struktureller Pfad, greift er nicht mehr; der Befund wird wieder blockierend und der ausgelaufene Eintrag in der Zusammenfassung gemeldet. Ausgelaufene Einträge gehören entfernt, nicht auf den neuen Snapshot fortgeschrieben.

### Recovery

1. **Fehler im Graphen oder in den Erwartungen**: Test ergänzen, Code korrigieren. Ein neuer Befund an einem produktiven Artefakt ist zuerst ein Verdacht gegen die eigene Auswertung.
2. **Echter Upstream-Defekt**: beim BSI melden, Issue verlinken, Befund mit Signatur, Snapshot und Begründung in die Allowlist aufnehmen. Betrifft der Defekt das Artefakt als Ganzes, ist der Lifecycle `blocked-by-upstream` das Mittel (ADR-7).
3. **Absicht des Upstreams**: Die Regel gehört korrigiert, nicht der Befund unterdrückt.

Ein Artefakt, das Stufe 3 nicht besteht, geht nicht in den Graphen ein; ein Artefakt, dessen Projektion nicht ableitbar ist, wird als eigener, redigierter Befund gemeldet und blockiert nur bei `supported`.

## SLSA Provenance

`.github/workflows/deploy.yml` generiert Build-Provenance über GitHub Artifact Attestations. Subject beider Attestierungen ist allein das Prüfsummen-Manifest `dist/SHA256SUMS` (`actions/attest` mit `subject-path: 'dist/SHA256SUMS'`): einmal als SLSA-Provenance (`https://slsa.dev/provenance/v1`), einmal mit der CycloneDX-SBOM der produktiven npm-Abhängigkeiten (`https://cyclonedx.org/bom`). Die Attestierungen werden OIDC-signiert und bei GitHub gespeichert; sie belegen, welcher Workflow-Lauf aus welchem Commit das Manifest erzeugt hat. Die SBOM beschreibt die Abhängigkeiten, kein Dateiinventar der Auslieferung.

**Manifestbindung.** `scripts/deployChecksums.mjs` schreibt `SHA256SUMS` als letzten Build-Schritt (`spaFallbackPlugin().closeBundle()` in `vite.config.ts`, nach Routen-Einstiegen, `404.html`, Sitemap, `robots.txt` und `.well-known/security.txt`). Es enthält je veröffentlichter Datei eine Zeile `<64 kleine Hexzeichen><zwei Leerzeichen><relativer Pfad>` mit LF, nach UTF-16-Codeunits sortiert, ohne Selbsteintrag. Die Dateimenge folgt der Packregel des gepinnten `actions/upload-pages-artifact` mit `include-hidden-files: true` aus `.github/workflows/deploy.yml`: Pfadkomponenten `.git` und `.github` fallen samt Unterbaum heraus, alle anderen Punkt-Namen wie `.well-known/` sind enthalten. Symlinks, andere nicht reguläre Dateitypen und Pfade außerhalb von `[A-Za-z0-9._/-]` oder mit leeren, `.`- oder `..`-Segmenten brechen den Build ab. Ein Test packt eine Fixture mit den tar-Optionen des gepinnten Uploaders und gleicht das Paket mit dem Manifest ab; ein zweiter prüft, dass `deploy.yml` den Uploader mit demselben SHA und `include-hidden-files: true` aufruft.

Subject ist das Manifest statt aller Dateien, weil `actions/attest` die Dateien eines `subject-path` vor jeder Deduplizierung zählt und oberhalb von 1.024 abbricht; `dist/` enthält mit den statischen Routen-Einstiegen mehr Dateien. Die Subject-Zahl bleibt damit eins, unabhängig von der Zahl der Routen.

**Katalogdateien der Auslieferung.** Vite kopiert `public/data` vollständig nach `dist/data`. Als ersten Schritt von `spaFallbackPlugin().closeBundle()` entfernt `pruneUndeliveredCatalogFiles()` (`vite.config.ts`) dort jede Datei nach dem Muster `catalog.json` oder `catalog-*.json`, die `listCatalogArtifactFileNames()` aus `src/domain/sourceRegistry.mjs` nicht nennt. `SHA256SUMS` bindet damit nur Katalogdateien von `supported`-Registereinträgen, auch wenn `public/data` noch Dateien eines Katalogs mit anderem Lifecycle enthält.

**Titelvertrag.** `scripts/check-seo-titles.mjs` prüft jede gebaute HTML-Datei aus `dist/` auf genau einen `<title>`, ein `og:title`-, ein Meta-Description- und ein `og:image:alt`-Feld ohne Gedankenstrich (U+2014). Maßgeblich ist, was der Browser darstellt: Die Prüfung liest jede Datei mit dem HTML-Parser von jsdom (`DOMParser`) und denselben Selektoren wie der DOM-Regressionstest des Generators. Kommentierte Tags zählen deshalb nicht, ein Attributwert kann kein scheinbares `content` vortäuschen, und ein maskierter Selektorwert wie `name="descript&#105;on"` zählt als zweites Description-Feld. Als `<title>` zählt nur ein Element im HTML-Namespace, wie es auch `document.title` liest: Der Titel eines Inline-SVG ist ein Bildtitel und zählt nicht mit, ein HTML-`<title>` im Body dagegen schon. Jede maskierte Form, die der Parser zu U+2014 auflöst, zählt mit — `&mdash;`, numerisch `&#8212;`/`&#x2014;` sowie die Windows-1252-Abbildung `&#151;`/`&#x97;`, numerisch auch ohne Semikolon; doppelt maskierte Folgen wie `&amp;#8212;` bleiben wörtlich. Fehlendes Ausgabeverzeichnis, null HTML-Dateien, fehlende oder doppelte Felder und Meta-Felder ohne `content` brechen fail-closed ab; die Prüfung repariert nichts. Jedes der vier Felder wird unabhängig von den anderen bewertet: Ein Lauf meldet jeden Verstoß jeder Datei als `Pfad: Feld`, und ein Strukturfehler in einem Feld verdeckt keinen Gedankenstrich in einem anderen. Sie läuft im Build (`spaFallbackPlugin().closeBundle()` in `vite.config.ts`, vor dem Manifest als letztem Schreibschritt), sodass ein Verstoß den Build rot färbt — der Generator-Regressionstest allein sähe ihn nicht, weil er die Quellvorlage statt des gebauten HTML liest. Von Hand: `npm run check:seo-titles -- --dist dist`.

**Pflichtprüfung.** `npm run check:deployment-manifest -- --dist dist` berechnet das Manifest aus dem fertigen Bestand neu und vergleicht es bytegenau mit `dist/SHA256SUMS`. Fehlendes Manifest, geänderte, zusätzliche oder entfernte Dateien und unzulässige Dateitypen führen zu Exit 1; die Prüfung repariert nichts. Sie läuft im Deploy direkt nach dem Build und vor beiden Attestierungen sowie im Pflichtcheck `validate` direkt nach dem Build unter derselben Bedingung (`scope != 'docs_only'`).

**Prüfung einer Live-Datei.** `npm run verify:deployment -- --manifest <SHA256SUMS> --file <datei> --path <pfad-im-manifest> --source-sha <40-stellige-commit-sha>` (`scripts/verifyDeployment.mjs`) prüft in dieser Reihenfolge:

1. Die Manifestbytes werden einmal gelesen und in eine private temporäre Kopie geschrieben; alle folgenden Schritte arbeiten auf diesen Bytes.
2. `gh attestation verify` bestätigt die Kopie zweimal, je Predicate-Typ einmal, mit `--repo dfurater/Grundschutz-Navigator`, `--signer-workflow dfurater/Grundschutz-Navigator/.github/workflows/deploy.yml`, `--source-ref refs/heads/main` und `--source-digest <source-sha>`. Die erwartete Commit-SHA kommt vom Prüfenden, nicht aus dem Manifest; die Attestierung eines anderen Commits genügt nicht.
3. Das Manifest wird strikt nach dem Buildformat geparst, dann wird die reguläre Zieldatei gehasht und mit dem Eintrag für `--path` verglichen. Für `--path SHA256SUMS` wird die Datei direkt mit den attestierten Manifestbytes verglichen.

`gh` läuft ohne Shell mit Argumentarray und einem Timeout von 60 Sekunden je Aufruf. Fehlende, doppelte oder unbekannte Optionen und eine ungültige SHA oder `--path` enden mit Exit 2; jede fehlgeschlagene Prüfung, auch fehlendes `gh`, Netzwerkfehler oder Timeout, mit Exit 1. Die temporäre Kopie wird auch im Fehlerfall entfernt.

Alle Actions in `.github/workflows/` sind auf 40-stellige Commit-SHAs statt auf verschiebbare Versions-Tags gepinnt.

## Sicherheitshinweise

- **Quellregister und Upstream-Grenzen** (`src/domain/sourceRegistry.mjs`, `scripts/security-guards.mjs`) verhindern, dass der Fetch auf fremde Repositories, externe Hosts, nicht registrierte Pfade oder unzulässige Refs umgelenkt wird. Pfad-Traversal, Symlinks bzw. andere nicht reguläre Tree-Einträge und ein OSCAL-Root-Type-Mismatch eines Produktartefakts führen geschlossen zum Abbruch. Begleitpfade sind nur `.json`-Dateien unter `MONITORED_UPSTREAM_ROOTS`, die im gepinnten Tree stehen.
- **Vollständiger Read-only-Tree-Diff** (`scripts/upstream-artifacts.mjs`) klassifiziert Änderungen unter allen überwachten Wurzeln als `added`, `modified` oder `removed`. Pfade, die weder Produkt-, Vokabular- noch Begleitdatei sind, werden als `unclassified` gemeldet, ohne ihren Blob zu laden oder sie auszuliefern. Unvollständige Trees sowie doppelte oder unsichere Pfade werden abgelehnt.
- **Catalog-Sync-Guard** (`scripts/catalog-sync-guard.mjs`) wendet auf jede PR, deren Diff gegen die Merge-Basis `upstream-manifest.json` enthält, eine Regel an: kein Diff-Pfad unter `scripts/` oder `.github/`, strikt gültiges Manifest-v2-Schema mit offiziellem Repository für altes und neues Manifest, Register-Abgleich der Produkteinträge, vorhandenes Profil je ausgeliefertem Katalog, eindeutige grammatikkonforme Begleitschlüssel, kanonische Dateireihenfolge und Signatur. Der neue Snapshot muss per GitHub Compare API `ahead` sein; nur eine PR, die nicht der Lane-PR ist, darf denselben Snapshot behalten. `verifySnapshotFiles` prüft jede Datei gegen Tree, Blob und Inhalt, verlangt, dass die Begleitmenge des Manifests genau der im Tree entdeckten Menge entspricht, und leitet Root-Typ und Lifecycle jedes Begleitartefakts erneut aus seinen Bytes ab. Auto-Merge erhält nur der Lane-PR mit Branch `chore/catalog-sync-<sha12>`, exaktem Titel und einem Diff, der ausschließlich `upstream-manifest.json` ändert. `scripts/sync-upstream-manifest.mjs` blockiert eine Signaturänderung bei unverändertem Snapshot vor jedem Schreibzugriff. Die Namespace-Inventur muss exakt allen direkten `.csv`-Mitgliedern des registrierten Verzeichnisses entsprechen; externe oder anderweitig unzulässige `ns`-Referenzen blockieren. Ausgenommen sind die vier `Taxonomy-L1`- bis `Taxonomy-L4`-Namespaces in `UNRESOLVED_BSI_NAMESPACE_URLS` (`scripts/vocabulary-utils.mjs`): `extractReferencedNamespaceUrls` überspringt genau diese URLs, weil ihre CSV-Dateien im BSI-Tree fehlen, und nimmt sie nicht in die Namespace-Inventur auf.
- **Ruleset-Preflight** (`scripts/catalog-sync-policy.mjs`) prüft vor schreibenden Sync-Aktionen Auto-Merge, Branch-Löschung, erwartete Required Checks, CodeQL und den Audit-Pin der Ruleset-Version. Der Ref-Scope muss `main` unabhängig vom Repository-Default-Branch über `~ALL` oder `refs/heads/main` abdecken; `exclude` muss leer sein. `~DEFAULT_BRANCH` und fnmatch-Globs gelten nicht als Nachweis. Jeder GitHub-Request des Preflights bricht nach `DEFAULT_REQUEST_TIMEOUT_MS` (30 s, `scripts/githubApiFetch.mjs`) ab und lässt den Preflight fehlschlagen.
- **Keine Integritätskette für Klasse 2**: Lokale Nutzerdokumente durchlaufen den Manifest-/Hash-Mechanismus nie und erben keine Provenienzindikatoren: `hash` existiert im OSCAL-Modell ausschließlich unter `back-matter/resource/rlinks/hashes` und beschreibt dort eine *referenzierte* Ressource — einen Dokument-Selbsthash gibt es nicht. Ein Verifikationsindikator im Sinne von Klasse 1 ist für ein lokales Dokument deshalb prinzipiell unmöglich. Für die Übernahme eines ausgelieferten Artefakts als Ausgangspunkt sieht der [Persistenzvertrag](./PERSISTENCE.md) eine Herkunftsangabe `derivedFrom` mit `contentSha256` im Envelope vor (Vorgabe ohne Umsetzung); sie hebt die Vertrauensklasse nicht an. Referenzier- und übernehmbar sind ausschließlich Artefakte mit `lifecycle: 'supported'`, weil nur sie materialisiert werden und die Laufzeitprüfung durchlaufen.
- **CodeQL-Abgrenzung**: CodeQL schützt Anwendungscode und Workflows, bewertet aber nicht die fachliche Richtigkeit des BSI-Kataloginhalts. Der BSI-Upstream wird als Datenquelle akzeptiert.

## Siehe auch

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Gesamtarchitektur
- [DOMAIN_MODELS.md](./DOMAIN_MODELS.md) — Domänenmodelle
- [FILTERING.md](./FILTERING.md) — Filter-System
- [PERSISTENCE.md](./PERSISTENCE.md) — Persistenzvertrag für lokale Arbeitsbereiche
- [VOCABULARY.md](./VOCABULARY.md) — Vokabular-System
- `src/domain/integrity.ts` — Integrity-Implementierung
- `src/state/CatalogContext.tsx`, `src/state/catalogArtifacts.ts` — Lade- und Prüfpfad
- `scripts/fetch-catalog.mjs` — Build-Skript
- `.github/workflows/deploy.yml` — Deployment mit SLSA
- `scripts/deployChecksums.mjs`, `scripts/verifyDeployment.mjs` — Prüfsummen-Manifest und Prüfbefehl
