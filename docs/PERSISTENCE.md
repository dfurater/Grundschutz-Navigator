# Persistenzvertrag für lokale Arbeitsbereiche

Dieser Vertrag legt verbindlich fest, wie der Navigator lokale Nutzerdokumente speichert, versioniert, referenziert, exportiert und löscht — und wo die Grenzen dieses Schutzes liegen.

Welches Schema für ein Dokument gilt, steht in der [Versionsmatrix](OSCAL_VERSION_MATRIX.md); womit und wo validiert wird, im [Validierungsvertrag](OSCAL_VALIDATION.md); wie die Integritätskette der öffentlichen BSI-Artefakte funktioniert, in [INTEGRITY.md](INTEGRITY.md).

## Status: Speicheradapter und Backup

`src/adapters/workspaceStore.ts` implementiert die Datenbank `gspp-workspace` mit Dexie 4.4.7. `src/domain/workspaceModel.ts` definiert Informationsverbünde, Envelopes, Entwürfe, Bindungen und die beiden Backup-Formate. `WorkspaceStore.open()` öffnet den Speicher ausdrücklich; der Katalogladepfad öffnet ihn nicht, `WorkspaceProvider` (`src/state/WorkspaceContext.tsx`) öffnet ihn beim ersten Betreten des Bereichs Informationsverbünde. Der Bereich bietet Bedienelemente zum Anlegen, Umbenennen und bestätigten Löschen von Informationsverbünden zum Export des Gesamt-Backups (`exportBackup()`) und zur bestätigten Löschung des gesamten Arbeitsbereichs (`deleteAll()`, §12). Die Station Profile legt Profile an (`addDocument()` im Zustand `draft` mit der ausgehenden Bindung in derselben Transaktion), nimmt Profil-Dateien auf (`addDocument()` im Zustand `imported`), sichert Entwürfe (`autosaveDraft()`), speichert explizit (`saveDocument()` mit dem vollständigen ausgehenden Bindungssatz), exportiert ein `export-ready`-Profil als reines OSCAL-JSON und löscht ein einzelnes Profil nach Bestätigung (`deleteDocument()`). Die Station SSP legt SSPs an (`addDocument()` im Zustand `draft` mit der Baseline-Bindung in derselben Transaktion), nimmt schema-geprüfte lokale SSP-Dateien als `imported` über `addDocument()` auf, sichert Entwürfe (`autosaveDraft()`), speichert explizit (`saveDocument()` mit dem vollständigen ausgehenden Bindungssatz), exportiert ein `export-ready`-SSP als reines OSCAL-JSON und löscht ein einzelnes SSP nach Bestätigung (`deleteDocument()`). Der Reiter Prüfung eines Profils setzt Prüfpunkte (`appendCheckpoint()`, Hash und struktureller Diff), hält Workspace-Entscheidungen fest (`appendDecision()`) und schreibt eine Freigabe über `saveDocument(..., approval)` als Aktion in `metadata.actions`. Die Station Assessment nimmt schema-geprüfte Assessment-Results-Dateien über `WorkspaceFileImport` und `addDocument()` als `imported` auf. `AssessmentResultsPage` liest den gespeicherten Stand; Ergebniswahl, Abschnittswahl und Detailauswahl bleiben im Arbeitsspeicher der Komponente. Die Lesepfade schreiben weder Quelle, UUIDs noch `metadata.last-modified`. Bedienelemente zum Aufnehmen weiterer Dokumenttypen gibt es nicht; die Datenschutzseite benennt diese Grenze.

`src/adapters/workspaceBackup.ts` prüft Backup-Bytes in `src/workers/workspaceBackup.worker.ts`; jedes enthaltene Dokument außerhalb des Zustands `draft` durchläuft in diesem Worker zusätzlich `processClass2OscalBytes()`, dieselbe Klasse-2-Kette wie `src/workers/oscalImport.worker.ts`. Kompilierte Schemazellen gelten dabei für alle Dokumente eines Bündels. Die Klasse-2-Dokumentgrenzen und die Bündelgrenze stehen in `src/domain/class2ImportLimits.mjs`. Die Schemawahl verwendet `metadata.oscal-version` und die gepinnte Versionsmatrix. Der Speicher schreibt weder Root-UUID noch `metadata.last-modified` fort; diese fachlichen Änderungen liefert der aufrufende Schreibvorgang.

Die Datenbank startet mit Speicher-Schemaversion 11 und einer zufälligen `workspaceMeta.databaseId` aus `crypto.randomUUID()`. `src/adapters/workspaceMigration.ts` prüft und migriert v1→v2→v3→v4→v5→v6→v7→v8→v9→v10→v11 innerhalb einer atomaren `versionchange`-Transaktion. Der v3-Schritt ergänzt die Datenbank-ID. Der v4-Schritt legt den leeren Store `methodikScopes` an und lässt bestehende Verbundzeilen ohne `scopeId`. Der v5-Schritt prüft die vorhandenen Scopezeilen, lässt Verbundzeilen ohne `requirementPackage` und ändert keinen Store. Der v6-Schritt prüft dieselben Stores nach der v5-Form und ändert keine Zeile außer der Speicher-Schemaversion von Dokument- und Metazeilen. Der v7-Schritt prüft sie nach der v6-Form, in der `items` höchstens die Abgrenzung trägt, und ändert ebenfalls nur die Speicher-Schemaversion von Dokument- und Metazeilen. Der v8-Schritt prüft sie nach der v7-Form, in der Entwurfszeilen kein `adoptionOrigins` tragen, und ändert ebenfalls nur die Speicher-Schemaversion von Dokument- und Metazeilen. Der v9-Schritt prüft sie nach der v8-Form, in der `evidence` jeder Scopezeile und `evidenceIds` jedes Eintrags leer sind, und ändert ebenfalls nur die Speicher-Schemaversion von Dokument- und Metazeilen. Der v10-Schritt prüft sie nach der v9-Form, in der kein Rolleneintrag `designation` trägt, und ändert ebenfalls nur die Speicher-Schemaversion von Dokument- und Metazeilen. Der v11-Schritt prüft sie nach der v10-Form, in der kein Eintrag `details.riskFramework` trägt, und ändert ebenfalls nur die Speicher-Schemaversion von Dokument- und Metazeilen. Jeder Schritt setzt die Speicher-Schemaversion der Dokument- und Metazeilen auf seine Zielversion. `src/test/browser/workspaceMigration.browser.test.ts` prüft die Migration und den Rettungsexport bei Abbruch.

## 0. Was OSCAL vorgibt und was dieses Projekt erfindet

| Herkunft | Gegenstand |
| --- | --- |
| **NIST-Vorgabe** | Die Pflichtmetadaten `title`, `last-modified`, `version`, `oscal-version`; `metadata.revisions` als Ort für Versionsstände; `last-modified` als Speicher-, nicht Bearbeitungszeitpunkt; die je Root-Modell unterschiedliche Persistenz der Dokument-UUID (siehe §5, [Quellen](#quellen)) |
| **Projektentscheidung** | Der Arbeitsbereich als Konstrukt; die Vertrauensklassen 1 und 2; der lokale Speicherschlüssel; die Speicher-Schemaversion; die Bindung von `href`-Werten an lokale Dokumente; Retention, Löschung und Quota-Politik |

**OSCAL kennt weder Persistenz noch einen Arbeitsbereich noch ein Vertrauensmodell.** Die Trennung ist vom Projekt zu tragen, zu implementieren und zu testen.

## 1. Dateninventar und Datenfluss

| Datenart | Ort | Kopien | Zugriff | Löschzeitpunkt |
| --- | --- | --- | --- | --- |
| Informationsverbund | IndexedDB `gspp-workspace`, Store `verbuende` | eine dauerhafte | Browserprofil des Geräts | Verbund- oder Gesamtlöschung |
| Originaldokument (`source`) | IndexedDB `gspp-workspace`, Store `documents` | eine dauerhafte | Browserprofil des Geräts | Dokument-, Verbund- oder Gesamtlöschung |
| Read-Model (`view`) | ausschließlich Arbeitsspeicher | keine dauerhafte | laufender Tab | Verlassen der Seite |
| Abgeleitete Indizes | IndexedDB, Indizes der Stores | `verbundId`, Root-Typ, OSCAL-Version, Werkzeugzeitpunkt und lokale Ziel-ID | wie Store | mit dem Store |
| Laufende Bearbeitung / Export-Draft | IndexedDB, Store `drafts` | eine, kurzlebig | wie Store | mit dem Dokument, spätestens beim Verwerfen |
| Referenzbindungen | IndexedDB, Store `bindings` | Verweise, keine Inhalte | wie Store | mit dem Dokument auf beiden Seiten |
| Prüfspur | IndexedDB, Store `reviewTrail` | Prüfpunkte mit Hash und strukturellem Diff, Workspace-Entscheidungen | wie Store | mit dem Dokument |
| Vergleichsbasis | IndexedDB, Store `reviewBaseline` | eine Quellkopie des zuletzt gesetzten Prüfpunkts | wie Store | mit dem Dokument oder dem nächsten Ersetzen |
| Anwendungsbereiche | IndexedDB, Store `methodikScopes` | eine Zeile je Anwendungsbereich | wie Store | Anwendungsbereichs- oder Gesamtlöschung |
| Arbeitsbereichsmetadaten | IndexedDB, Store `workspaceMeta` | eine | wie Store | Gesamtlöschung |
| Klasse-2-Suchindex | ausschließlich Arbeitsspeicher | abgeleitet | laufender Tab | Verlassen der Seite |
| Exportdatei | Dateisystem des Nutzers | beliebig viele | Nutzer und wer sein Gerät erreicht | **außerhalb der Reichweite der Anwendung** (§12) |

### Freitextfelder als eigene Kategorie

`remarks`, `part.prose` und `description` existieren quer durch alle Root-Modelle und sind inhaltlich nicht eingrenzbar; dort können besondere Kategorien personenbezogener Daten landen. Diese Kategorie wird in Löschung (§12) und Grenzaussagen (§13) mitgeführt.

### Datenfluss

```
Datei des Nutzers
  → Klasse-2-Eingangsgrenze (Größen-, Tiefen-, Knotenlimits; fail-closed)
  → Envelope mit source
  → Store documents
  → view (nur Arbeitsspeicher, jederzeit neu ableitbar)
  → Anzeige
```

Es gibt **keinen** Rückweg aus dem Arbeitsbereich nach außen außer dem vom Nutzer ausgelösten Export. Dokumentinhalte gelangen nicht in URL-Parameter, Filter- oder Suchzustände, Konsolenausgaben, Fehlermeldungen oder Diagnoseansichten. Der URL-Sync der Katalogfilter bleibt auf Klasse 1 beschränkt.

## 2. Strukturelle Trennung der beiden Datenklassen

**Klasse 1 bekommt im Arbeitsbereich keinen Store.** Der Arbeitsbereich kann Klasse-1-Inhalte nicht aufnehmen, weil es keinen Ort dafür gibt ([ADR-3](https://linear.app/grundschutz-plus-plus/issue/ADR-3)).

Öffentliche BSI-Artefakte kommen ausschließlich aus `public/data/` über den Fetch- und Hashpfad aus [INTEGRITY.md](INTEGRITY.md). Im Arbeitsbereich liegt allenfalls ein Verweis (`artifactKey`), niemals ein Inhalt. Daraus folgt:

- Ein Klasse-2-Dokument läuft nie über den Manifest-/Hash-Mechanismus.
- Ein Klasse-2-Dokument erbt keine Provenienz- oder Hashindikatoren.
- Die Anwendung führt Klasse-2-Dokumente dauerhaft als lokal und unverifiziert.

Der letzte Punkt ist eine Modelltatsache: `hash` existiert im OSCAL-Modell ausschließlich unter `back-matter/resource/rlinks/hashes` und beschreibt dort eine *referenzierte* Ressource. Ein Dokument-Selbsthash existiert nicht; ein Verifikationsindikator im Sinne von Klasse 1 ist für ein lokales Dokument **prinzipiell unmöglich**.

### Bindung an einen Katalogstand

Ein lokales Dokument mit einer Bindung auf einen BSI-Katalog trägt je Katalog das Paar `assessed-against-catalog-key`/`assessed-against-catalog-commit` auf `metadata.props` ([PROJECT_PROPS.md](PROJECT_PROPS.md)). Das Paar ist der einzige Katalogbezug im Arbeitsbereich; Katalogbytes liegen in keinem Store. `src/domain/workspaceCatalogPin.ts` setzt das um:

- Die Neuanlage von Profil und SSP und jedes explizite Speichern eines Profils oder SSP ergänzen für eine Katalogbindung ohne Paar den ausgelieferten Stand (`withCatalogPins`). Ein vorhandenes Paar bleibt unverändert.
- Ausgeliefert ist ein Stand, wenn der in der Sitzung geladene Katalog die Hashprüfung aus [INTEGRITY.md](INTEGRITY.md) bestanden hat und `source.commit_sha` seines Manifests dem Paar entspricht. Die Auslieferungstiefe je `catalogKey` ist eins: Der Build liefert nur den aktuellen Stand unter `public/data/` aus.
- `catalogPinStatus` liefert je Dokument `bound`, `pending` (Katalog noch nicht geladen), `unpinned` (kein Paar), `not-delivered` (anderer ausgelieferter Stand, oder der Katalog ist registriert, aber nicht `supported` und damit nicht ausgeliefert; dann ohne Bindungsangebot für diesen Katalog und mit `undelivered: true`, auch wenn für einen anderen gebundenen Katalog ein neuerer Stand angeboten wird), `unverified` (Hashprüfung nicht bestanden) oder `invalid` (Projekt-Props sperren den Schreibpfad oder ein Paar nennt einen nicht registrierten Katalog). Außer `bound` ist jeder Zustand ein Schreibschutz für Bearbeiten, Speichern und Prüfentscheidungen jedes Dokumenttyps; Lesen, Export und Löschen bleiben möglich.
- Ein vorhandenes Paar wird auch ohne gespeicherte Katalogbindung geprüft: Der Dateiimport legt ein Dokument mit leerem Bindungssatz an, und ein noch nicht zugeordneter Import behält die Bewertungsgrundlage aus seiner Quelle. Ist der Katalog eines solchen Paars in der Sitzung noch nicht geladen, fordert der `WorkspaceProvider` ihn an.
- Die Sperre wirkt entlang lokaler Bindungen weiter (`applyCatalogPins`, zyklussicher): Importiert ein SSP ein lokales Profil, dessen Stand nicht gebunden ist, erbt das SSP den Zustand als `inherited`. Eine geerbte Sperre betrifft nur Prüfpunkte, Prüfentscheidungen und Freigaben (`reviewLocked`), nicht das Bearbeiten (`editLocked`); die Diagnose steht beim referenzierten Dokument. `createWorkspaceDocuments` übergibt dieselbe Ableitung als `ReviewGuard` an `appendCheckpoint`, `appendDecision` und ein Speichern mit Freigabe; `WorkspaceStore` wertet sie in der Schreibtransaktion gegen die dort gelesenen Dokumente und Bindungen des Verbunds aus. Die Sperre besteht damit nicht nur in der Oberfläche, und ein anderer Tab kann sie zwischen Prüfung und Schreiben nicht umgehen. Geerbt wird nur über lokale Bindungen, deren Referenz die Quelle noch trägt.
- `applyCatalogPins` hält je Bindung jede Katalogbindung aus dem Dokumentgraphen heraus, deren Katalog kein Paar hat oder deren Paar nicht dem ausgelieferten Stand entspricht, bei `invalid` alle Katalogbindungen des Dokuments; die Kante zeigt „Gebundener Katalogstand gesperrt“ und löst gegen keinen anderen Stand auf. Die Anwendung lädt dafür nichts aus dem Upstream nach.
- Die Diagnosecodes `OSCAL_WORKSPACE_CATALOG_PIN_MISSING`, `…_NOT_DELIVERED`, `…_UNVERIFIED` und `…_INVALID` tragen nur Code und Pfad `/metadata/props`, keinen Schlüssel und keinen Commit.
- Ein Profil oder SSP ohne Paar bietet die Aktion „An ausgelieferten Stand binden“ an; sie schreibt das Paar als explizites Speichern und übernimmt dabei einen offenen Entwurf. Die Neuanlage von Profil und SSP wählt einen BSI-Katalog erst nach bestandener Hashprüfung als Ziel. Ein vorhandenes Paar ändert die Anwendung nicht.

Der Katalog-Viewer wertet keine Paare aus und zeigt stets den zuletzt ausgelieferten Stand.

## 3. Speichervertrag

### Datenbank und Stores

`WorkspaceStore` hält mehrere Informationsverbünde in einer IndexedDB-Datenbank `gspp-workspace` und verwendet **Dexie** (exakter Pin in `package.json`).

| Store | Schlüssel | Inhalt |
| --- | --- | --- |
| `verbuende` | `verbundId` | Name, Werkzeugzeitstempel, optionale `scopeId` und optionales `requirementPackage` des Informationsverbunds |
| `documents` | `localId` | Envelope einschließlich `verbundId` und `source` |
| `drafts` | `localId` | laufende Bearbeitung, Export-Draft |
| `bindings` | `[fromLocalId, pointer]` | explizite Referenzbindungen (§7) |
| `reviewTrail` | `[localId, sequence]` | Prüfpunkte und Workspace-Entscheidungen (§9) |
| `reviewBaseline` | `localId` | Quellkopie des zuletzt gesetzten Prüfpunkts für den nächsten Diff |
| `methodikScopes` | `scopeId` | Name, Zeitstempel, `items` mit höchstens einer Abgrenzung und den Kontexteinträgen (§3, Transaktionsgrenzen), Belegindex `evidence` (§3, Belege der gemeinsamen Grundlagen) |
| `workspaceMeta` | fester Schlüssel | zufällige `databaseId`, `storageSchemaVersion`, Zeitstempel |

Indizes auf `documents`: `verbundId`, `rootType`, `oscalVersion`, `savedAt`. `bindings` besitzt den Zielindex `target.localId`; der zusammengesetzte Primärschlüssel lautet `[fromLocalId, pointer]`. `reviewTrail` besitzt den Index `localId`. Namen und Dokumenttitel sind keine Indexschlüssel.

**Das `view` wird nicht persistiert.** [ADR-2](https://linear.app/grundschutz-plus-plus/issue/ADR-2) bestimmt es als Projektion, nicht als Wahrheit; es wird beim Laden abgeleitet und nur im Arbeitsspeicher gehalten.

### Envelope

| Feld | Bedeutung |
| --- | --- |
| `localId` | lokal vergebener, stabiler Speicherschlüssel (§5) |
| `verbundId` | Zugehörigkeit zu genau einem Informationsverbund, mit `crypto.randomUUID()` vergeben |
| `storageSchemaVersion` | Version der **Speicherstruktur**, nicht des Dokuments (§6) |
| `rootType` | einer der acht OSCAL-Root-Keys |
| `oscalVersion` | Kopie aus `source.<root>.metadata.oscal-version`, für die Schemawahl beim Laden |
| `trustClass` | stets `class-2-local-user` |
| `documentState` | `imported` \| `draft` \| `export-ready` (§4) |
| `derivedFrom` | Herkunft bei Übernahme aus dem Quellregister, sonst nicht gesetzt (§8) |
| `createdAt`, `savedAt` | **Werkzeug**zeitstempel, getrennt von `metadata.last-modified` (§9) |
| `backupSavedAt` | nur nach einer Wiederherstellung: der `savedAt`-Wert aus dem Bündel; beide Bündel-Exporte geben ihn wieder als `savedAt` aus, ein echter Schreibvorgang führt ihn nicht mit (§11) |
| `source` | das rohe, verlustfreie OSCAL-Dokument |

Alle Envelope-Felder sind Projektkonstrukte. Keines wird jemals in ein exportiertes OSCAL-Dokument geschrieben, und keines wird jemals aus einem importierten Dokument gelesen.

Eine Entwurfszeile in `drafts` trägt `localId`, `savedAt`, `source`, nach einer Wiederherstellung `backupSavedAt` und optional `adoptionOrigins`: die Herkunft neuer Geschäftsprozesse eines SSP-Entwurfs als nichtleere Abbildung kleingeschriebener Prozess-UUIDs auf eine Verbund-UUID oder `null`. `autosaveDraft()` schreibt sie zusammen mit `source`, lässt eine leere Abbildung ohne Fehler weg und weist jede andere Form, auch ein Array oder `null`, mit `WORKSPACE_DRAFT_INVALID` ab; die Backup-Strukturprüfung in `src/adapters/workspaceBackupStructure.ts` lässt das Feld ab Speicherversion 8 zu und weist eine andere Form, auch eine leere Abbildung, mit dem Bündel ab.

### Transaktionsgrenzen

Eine fachliche Operation ist genau eine IndexedDB-Transaktion. Es gibt keinen Zustand, in dem ein Dokument gespeichert ist, seine Bindungen aber nicht — oder umgekehrt.

| Operation | umfasst |
| --- | --- |
| Dokument speichern | `documents`, `bindings` (alle in diesem Vorgang geänderten), `drafts` (Verwerfen), `reviewTrail` (nur bei Freigabe), `workspaceMeta` |
| Autosave eines Entwurfs | `drafts`, `workspaceMeta` |
| Dokument aufnehmen | `documents`, Verbundprüfung, `workspaceMeta` und die mitgegebenen ausgehenden `bindings` des neuen Dokuments |
| Dokument ersetzen | `documents`, `drafts`, `reviewBaseline` (Verwerfen), `workspaceMeta`; alle Bindungen bleiben erhalten |
| Prüfpunkt setzen | `documents`, `drafts` (beide lesend), `reviewTrail`, `reviewBaseline`, `workspaceMeta` |
| Workspace-Entscheidung | `documents`, `drafts` (beide lesend), `reviewTrail`, `workspaceMeta` |
| Bindung setzen oder entfernen | `documents`, `bindings`, `workspaceMeta` |
| Anwendungsbereich anlegen oder umbenennen | `methodikScopes`, `workspaceMeta` |
| Abgrenzung oder Kontexteintrag speichern | seine Zeile in `methodikScopes`, `workspaceMeta` |
| Anwendungsbereich löschen | seine Zeile in `methodikScopes`, zugeordnete Zeilen in `verbuende`, `workspaceMeta` |
| Verbund zuordnen oder Zuordnung ändern | `verbuende`, beteiligte Zeilen in `methodikScopes`, `workspaceMeta` |
| Verbund anlegen oder umbenennen | `verbuende`, `workspaceMeta`, bei Zuordnung auch `methodikScopes` |
| Anforderungspaket festlegen oder aufheben | `verbuende` (lesend auch `documents`), `workspaceMeta` |
| Verbund löschen | `verbuende`, bei Zuordnung auch `methodikScopes`, seine `documents`, `drafts`, `bindings` beider Richtungen, `reviewTrail`, `reviewBaseline`, `workspaceMeta` |
| Dokument löschen | `documents`, `drafts`, `bindings` beider Richtungen, `reviewTrail`, `reviewBaseline` |
| Backup exportieren | alle vorhandenen Stores in einer lesenden Transaktion |
| Gesamt-Restore vorschauen | alle acht Stores in einer lesenden Transaktion; Zielvergleichssatz und Zeilenanzahlen |
| Backup wiederherstellen | `methodikScopes`, `verbuende`, `documents`, `drafts`, `bindings`, `reviewTrail`, `reviewBaseline`, `workspaceMeta`; ersetzt den gesamten Bestand und schreibt den Metazeitstempel fort |
| Verbund-Backup exportieren | alle vorhandenen Stores in einer lesenden Transaktion; gelesen werden der Verbund, bei Zuordnung seine Zeile aus `methodikScopes`, seine `documents`, `drafts`, `bindings`, `reviewTrail`, `reviewBaseline` und `workspaceMeta` zur Versionsprüfung |
| Verbund-Backup wiederherstellen | Lesende konsistente Vorschau über alle acht Stores; Bestätigung vergleicht Datenbankidentität, Versionen, Zielbereich und die Zielzeile des Anwendungsbereichs vor jeder Mutation, ersetzt ausschließlich den enthaltenen Verbund atomar, legt einen fehlenden Anwendungsbereich an oder schreibt den Stempel eines Anwendungsbereichs fort, dem der Verbund neu beitritt, und schreibt den Metazeitstempel fort |
| Migration | alle Stores, ein einziger `versionchange` |

Der Adapter öffnet für jede Schreiboperation genau eine Transaktion über die betroffenen Stores und prüft darin die gespeicherte Schemaversion. `listDocuments()` liest per Cursor und liefert Envelopemetadaten ohne `source`; `getDocument()` lädt einen einzelnen vollständigen Quellgraphen. `saveDocument()`, `setBinding()` und `removeBinding()` verlangen den geladenen Dokumentvergleichswert `expectedSavedAt` und vergleichen ihn innerhalb derselben Transaktion mit dem gespeicherten `savedAt`; bei Abweichung bricht `WORKSPACE_SAVE_CONFLICT` den Vorgang ab. Jede Schreibtransaktion bildet einen Stempel, der mindestens eine Millisekunde nach `workspaceMeta.savedAt` liegt; jedes in ihr geschriebene `savedAt` und das fortgeschriebene `workspaceMeta.savedAt` erhalten diesen Stempel. `workspaceMeta.savedAt` ist damit nie kleiner als ein vergebener Vergleichswert, und jeder neue Vergleichswert liegt über allen zuvor vergebenen. `setBinding()`, `removeBinding()` und das Entfernen eingehender Bindungen bei einer Dokumentlöschung schreiben den Vergleichswert des jeweiligen Ausgangsdokuments innerhalb derselben Transaktion fort; aufrufende Ansichten laden ihn vor einem weiteren Speichern oder Ändern einer Bindung neu. Auch das Entfernen einer bereits fehlenden Bindung verlangt den aktuellen Dokumentvergleichswert. `replaceDocument()` verwendet dieselbe Konfliktprüfung und erhält `localId`, `verbundId`, Herkunft und Bindungen beider Richtungen. `saveDocument()`, `replaceDocument()` und `autosaveDraft()` prüfen zusätzlich `expectedDraftSavedAt` gegen das `savedAt` des gespeicherten Entwurfs; `null` verlangt, dass kein Entwurf existiert. Bei Abweichung bricht `WORKSPACE_SAVE_CONFLICT` den Vorgang ab, und der gespeicherte Entwurf bleibt unverändert. Autosave schreibt `documents.savedAt` nicht fort, deshalb erkennt erst dieser Entwurfsvergleich einen Entwurf, den eine andere Verbindung nach dem Laden gespeichert hat. `saveDocument()` mit nichtleeren `adoptionSources` liest in derselben Transaktion die `scopeId` des Dokumentverbunds und jedes genannten Quellverbunds; fehlt die des Dokumentverbunds, ist ein Quellverbund der Dokumentverbund selbst oder weicht die eines Quellverbunds ab, bricht `SSP_PROCESS_ADOPT_SCOPE_CHANGED` den Vorgang ab. Nach jeder erfolgreichen Schreibtransaktion über `write()` außer der von `autosaveDraft()` ruft der Adapter `announceWorkspaceChange()`; die Migrationsschritte in der `versionchange`-Transaktion beim Öffnen melden nichts. `announceWorkspaceChange()` liegt in `src/adapters/workspaceChangeSignal.ts`; stellt die Laufzeitumgebung `BroadcastChannel` bereit, sendet die Funktion die Meldung an die anderen Tabs, sonst entfällt sie. Empfangen wird sie dort nur von Listenern, die `onWorkspaceChange()` angemeldet haben: `useScopeSsps()` im SSP-Editor und der `WorkspaceProvider`, der daraufhin Verbünde, Anwendungsbereiche und Belegstände neu liest.

Ein Verbund speichert seine optionale Zuordnung ausschließlich unter `scopeId` in `verbuende`. `assignVerbuende()` ordnet eine Liste bisher unzugeordneter Verbünde atomar zu. `changeVerbundScope()` setzt, wechselt oder entfernt die Zuordnung eines Verbunds. Der Vergleich in der Schreibtransaktion umfasst `savedAt` jeder beteiligten Verbund- und Scopezeile. `null` kennzeichnet eine erwartete fehlende Zuordnung. Zuordnen, Umhängen und Löschen eines Mitglieds schreiben die Stempel aller betroffenen Scopezeilen fort. Anlegen, Umbenennen und jedes Fortschreiben einer Scopezeile, auch beim Neubeitritt eines Verbund-Restores, prüfen die geschriebene Zeile gegen die Bündelform einschließlich der Grenze von 10 MiB serialisiertem UTF-8; eine Verletzung meldet `WORKSPACE_SCOPE_INVALID` und ändert nichts. `deleteVerbund()` erhält die Scopezeile auch bei der Löschung des letzten Mitglieds. Die Aufrufe von `renameVerbund()` und `deleteVerbund()` mit Zuordnung benötigen einen Verbund- und einen Scope-Vergleichswert. Der Workspace-Provider lädt beide Vergleichswerte für die bestehenden Umbenennen- und Löschen-Aktionen beim Öffnen, Neuladen und nach erfolgreichem Schreiben. Abweichende Vergleichswerte melden `WORKSPACE_SAVE_CONFLICT`, unbekannte Scope-IDs `WORKSPACE_SCOPE_NOT_FOUND`. Die Diagnose enthält weder Namen noch IDs.

Ein Verbund speichert sein aktives Anforderungspaket unter `requirementPackage` in `verbuende` (`src/domain/workspaceModel.ts`): `packageId` (zufällige UUID, workspaceweit eindeutig), `baseline` mit `localId` und vollständigem `DocumentSnapshot` (`stand`) eines gespeicherten `profile` oder `catalog` desselben Verbunds und `sourcePins`. `sourcePins` enthält immer `{ kind: 'local', localId, stand }` der Baseline und zusätzlich `{ kind: 'class-1', artifactKey, snapshotCommit, contentSha256 }`, wenn die Baseline ein vollständiges `derivedFrom` trägt, dessen `artifactKey` ein `oscal`-Eintrag in `src/domain/sourceRegistry.mjs` ist (`classOneSource()`); ohne diesen Pin oder bei einem Pin, dessen `artifactKey` nicht im Register steht (`classOnePin()`), zeigt die Oberfläche „Quellenstand offen“. Die Festlegung liest keine Netzquelle. `setRequirementPackage(verbundId, { savedAt, baselineSavedAt }, baselineLocalId)` vergleicht in der Schreibtransaktion `savedAt` der Verbundzeile und des Baselinedokuments, berechnet den Stand vorher im Prüfspur-Worker und behält bei einer Neufestlegung die vorhandene `packageId`. `clearRequirementPackage(verbundId, { savedAt })` entfernt das Feld unter dem Vergleich der Verbundzeile. Abweichende Vergleichswerte und ein gelöschtes Baselinedokument melden `WORKSPACE_SAVE_CONFLICT`; ein Dokument eines anderen Verbunds, ein anderer Root-Typ als `profile` oder `catalog` und eine bereits vergebene `packageId` melden `WORKSPACE_PACKAGE_INVALID`. Fehlt dem Baselinedokument `uuid`, `metadata.version`, `metadata.oscal-version` oder `metadata.last-modified` (`missingStandFields()`), meldet der Writer `WORKSPACE_PACKAGE_STAND_INCOMPLETE`. Beide Writer ändern bei einer Ablehnung nichts. `listRequirementPackages()` liefert den Zustand jedes Verbunds mit Paket (`src/domain/requirementPackage.ts`): `unresolvable`, wenn das Baselinedokument fehlt (das Feld bleibt gespeichert), `set` bei gleichem Stand nach `sameStand()`, sonst `stale`. Der Content-Hash entsteht nur, wenn Root-Typ, UUID, `last-modified`, `version` und `oscal-version` des Dokuments dem festgelegten Stand gleichen. Jede Baseline wird in einer eigenen Lesetransaktion geladen und vor der nächsten verarbeitet. Weil `profile` und `catalog` beim inhaltlichen Speichern UUID und `last-modified` neu vergeben (§5), wird ein festgelegtes Paket nach jeder inhaltlichen Änderung `stale` und erst durch erneutes Festlegen wieder `set`. Der Zustand benennt die Grundlage und prüft keinen Paketinhalt.

Ein Anwendungsbereich speichert seine Abgrenzung nach BSI-Standard 300-1 § 2.3 als einzigen Eintrag der Kategorie `scope` in `items` (`src/domain/scopeBoundary.ts`): `itemId` (zufällige UUID, bleibt bei jeder Überarbeitung gleich), `category: "scope"`, optional `content`, `details` mit den sechs Textfeldern `organization`, `processCoverage`, `infrastructure`, `externalParties`, `interfaces` und `exclusions`, optional `source` mit `label` und optional `version` und `issuedAt` (`YYYY-MM-DD` eines existierenden Kalendertags), optional `responsibility` mit `role` und `party` sowie `evidenceIds` und die leeren Arrays `conflictsWith` und `supersedes`. Jeder Text ist getrimmt und NFC-normalisiert; leere optionale Angaben entfallen. `saveScopeBoundary(scopeId, expectedSavedAt, input)` übernimmt die gespeicherten `evidenceIds` der Abgrenzung, vergleicht `expectedSavedAt` in der Schreibtransaktion mit dem `savedAt` des Anwendungsbereichs, meldet bei Abweichung `WORKSPACE_SAVE_CONFLICT`, bei ungültigem Datum oder einer Zeile außerhalb der Bündelform `WORKSPACE_SCOPE_INVALID`, ersetzt nur den Eintrag der Kategorie `scope` und schreibt `savedAt` und `workspaceMeta.savedAt` fort. `scopeBoundaryState()` liefert „Fehlt“ ohne Eintrag, „Erfasst“, wenn alle sechs Detailfelder, `source.label`, `version` oder `issuedAt`, `role` und `party` nichtleer sind, sonst „Offen“ mit den fehlenden Feldern; ein fehlendes Detailfeld zählt wie ein leeres. Karte, Editor und Restoreklärung der Abgrenzung lesen nur den Eintrag der Kategorie `scope` (`boundaryItem()`); Einträge anderer Kategorien zeigen sie auch im schreibgeschützten Bestand einer neueren Speicherversion nicht an. „Erfasst“ bedeutet vollständig dokumentiert, nicht von der Institutionsleitung festgelegt. Der angezeigte Quellenstand stammt ausschließlich aus `source`.

Neben der Abgrenzung trägt `items` die Kontexteinträge nach BSI-Standard 300-1 §§ 2.1, 2.2, 2.4 und 2.7–2.10 (`src/domain/scopeItems.ts`). Ein Kontexteintrag hat `itemId` (zufällige UUID), `category` aus `context`, `compliance`, `stakeholder`, `policy`, `roles`, `communication`, `document-control` und `leadership-input`, optional `content`, `details`, optional `source` und `responsibility` in der Form der Abgrenzung, die UUID-Listen `evidenceIds`, `conflictsWith` und `supersedes` ohne Duplikate in beliebiger Schreibweise und optional `reviewDueAt` (`YYYY-MM-DD`). `details` ist je Kategorie ein geschlossenes Objekt aus `SCOPE_ITEM_DETAILS`; jedes Detailfeld darf fehlen und ist sonst ein Text, `side` (`internal`, `external`), `compliance.kind` (`legal`, `regulatory`, `contractual`, `internal`) `leadership-input.purpose` (`scope`, `process-protection`, `process-order`, `resources`, `policy`, `other`) und `roles.designation` (`institution-management`) nur einer ihrer Werte. `roles.designation` kennzeichnet einen Rolleneintrag als Teil der Institutionsleitung; die Kennzeichnung ist eine Angabe der ISB ohne Prüfung von Identität oder Befugnis, mehrere aktive Rolleneinträge eines Bereichs dürfen sie tragen, und sie zählt nicht zu den Pflichtangaben eines erfassten Eintrags. `leadership-input` erlaubt `subjectTitle` und `riskFramework` nur bei `purpose: "other"` und `process` mit den UUIDs `verbundId`, `sspLocalId` und `processUuid` nur bei `purpose: "process-protection"`. Jeder Text ist getrimmt und NFC-normalisiert. Für alle Einträge eines Bereichs gilt (`scopeItemsConsistent()`), wobei UUIDs ohne Rücksicht auf Groß- und Kleinschreibung verglichen werden: `itemId` ist eindeutig; `conflictsWith` verweist auf andere Einträge desselben Bereichs; `supersedes` verweist auf andere Einträge derselben Kategorie desselben Bereichs und bildet keinen Zyklus; `scope`, `policy`, `communication` und `document-control` haben höchstens einen aktiven Eintrag, also einen, den kein Eintrag über `supersedes` ersetzt; höchstens ein aktiver Eintrag trägt `details.riskFramework`. `saveScopeItem(scopeId, expectedSavedAt, item, expectedProcess?)` normalisiert die Texte des Eintrags, vergleicht `expectedSavedAt` in der Schreibtransaktion mit dem `savedAt` des Anwendungsbereichs, legt den Eintrag mit leerem `evidenceIds` an oder ersetzt den Eintrag gleicher `itemId` in beliebiger Schreibweise unter dessen gespeicherter `itemId` und dessen gespeicherten `evidenceIds` und schreibt `savedAt` und `workspaceMeta.savedAt` fort. Eine Abweichung meldet `WORKSPACE_SAVE_CONFLICT`, eine unbekannte `scopeId` `WORKSPACE_SCOPE_NOT_FOUND`; ein ungültiger Eintrag, eine geänderte Kategorie unter derselben `itemId`, die Kategorie `scope`, eine Zeile, die eine der Querregeln oder die Bündelform verletzt, und ein neuer oder geänderter Prozessbezug einer Leitungsvorgabe, dessen `sspLocalId` keinen exakten Schlüssel, aber ohne Rücksicht auf Groß- und Kleinschreibung mehrere Dokumente trifft, dessen Verbund nicht dem Anwendungsbereich zugeordnet ist, dessen `sspLocalId` kein `system-security-plan` dieses Verbunds ist, in dessen SSP nicht genau eine Komponente mit `type: business-process` und dieser UUID ohne Rücksicht auf Groß- und Kleinschreibung steht oder dessen SSP-Root-UUID ohne Rücksicht auf Groß- und Kleinschreibung ein weiteres SSP-Dokument eines Verbunds desselben Anwendungsbereichs trägt, melden `WORKSPACE_SCOPE_INVALID`. Ein neuer oder geänderter Prozessbezug verlangt `expectedProcess` mit `savedAt` der Ziel-SSP und `savedAt` des Verbunds, dem die SSP gehört; der Writer vergleicht beide in derselben Schreibtransaktion und meldet `WORKSPACE_SAVE_CONFLICT`, wenn `expectedProcess` fehlt, die SSP fehlt oder einer der beiden Werte abweicht. Jede Ablehnung ändert nichts. Der Writer löst `verbundId` und `sspLocalId` eines neuen oder geänderten Prozessbezugs über den exakten Schlüssel auf, sonst über den einzigen Treffer ohne Rücksicht auf Groß- und Kleinschreibung; mehrere Treffer gelten als nicht aufgelöst. Die Zugehörigkeit des aufgelösten Verbunds zum Anwendungsbereich und der SSP zum Verbund prüft er exakt über die gespeicherten Schlüssel und speichert den Bezug mit der gespeicherten `verbundId`, der gespeicherten `localId` der SSP und der `uuid` der Komponente. Ein Prozessbezug, dessen drei UUIDs ohne Rücksicht auf Groß- und Kleinschreibung mit dem gespeicherten Bezug desselben Eintrags übereinstimmen, bleibt beim Überarbeiten in der gespeicherten Form erhalten und wird nicht erneut gegen den Bestand geprüft, solange seine `verbundId` und `sspLocalId` exakt den gespeicherten Schlüsseln gleichen oder unter ihnen keine Verbund- beziehungsweise Dokumentzeile steht. Benennt einer der beiden Schlüssel exakt eine andere vorhandene Zeile, gilt der Bezug als geändert und wird über den exakten Schlüssel aufgelöst. Die Bündelform prüft am Prozessbezug nur die drei UUIDs; ein Bezug, dessen Verbund oder SSP später umgehängt, gelöscht oder beim Restore nicht mitgebracht wird, bleibt gespeichert und bleibt beim Überarbeiten erhalten. Der Store bietet keine Operation, die einen einzelnen Eintrag entfernt.

`listScopeProcesses(scopeId)` liest in einer Lesetransaktion die Dokumentzeilen mit `rootType: system-security-plan` der Verbünde mit `scopeId` dieses Anwendungsbereichs, ohne Zeilen aus `drafts`, und liefert je SSP `verbundId`, Verbundname, `savedAt` des Verbunds, `localId`, `savedAt` der SSP, optional `metadata.title`, optional die kleingeschriebene Root-UUID und die Komponenten mit `type: business-process` und gültiger UUID mit `uuid` und optional `title`. Aus diesem Stand löst `resolveScopeProcess()` (`src/domain/scopeProcessReference.ts`) einen gespeicherten Prozessbezug auf: Verbund und SSP ausschließlich über ihre exakten gespeicherten Schlüssel, die Prozess-UUID ohne Rücksicht auf Groß- und Kleinschreibung. Ergebnis ist `resolved` mit SSP und Prozess, `missing`, wenn Verbund, SSP oder Komponente fehlen, auch wenn eine SSP mit anders geschriebenem Schlüssel besteht, oder `ambiguous` mit `reason: shared-root`, wenn ein weiteres gelistetes SSP-Dokument dieselbe Root-UUID trägt, beziehungsweise `reason: duplicate-process`, wenn die SSP mehrere Komponenten mit der Prozess-UUID führt. Wählbar sind nur Prozesse, die nicht `ambiguous` wären (`scopeProcessOptions()`); bei gleicher sichtbarer Anzeige aus Verbundname, SSP-Titel und Prozesstitel in der Reihenfolge der Auswahl oder der Übersicht (`scopeProcessOptionText()`, `scopeProcessReferenceText()`; mit Trennzeichen, Leerraum zusammengefasst; gespeicherte Titel bleiben unverändert) trägt eine Option ein `marker` aus dem kürzesten eindeutigen Anfang der Prozess-UUID (mindestens acht Zeichen) und bei Bedarf SSP-ID und Verbund-ID. `deriveScopeFoundations()` hält eine Leitungsvorgabe mit `purpose: process-protection` und Prozessbezug bei `missing` oder `ambiguous` offen und nennt die Ursache (`process.unresolved`, `process.shared-root`, `process.duplicate-process`); solange die SSPs für die aktuelle Anfrage nicht gelesen sind, etwa nach dem Neulesen der Verbundliste oder einer Schreibmeldung eines anderen Tabs, gilt der Bezug als ungeprüft und hält die Vorlage ebenfalls offen.

#### Institutioneller Risikorahmen

Der institutionelle Risikorahmen nach BSI-Standard 300-1 § 2.11 und Anhang 3 Nr. 1–8 und 10 ist ein Eintrag der Kategorie `leadership-input` mit `purpose: "other"`, `subjectTitle: "Institutioneller Risikorahmen"` und `details.riskFramework` (`src/domain/riskFramework.ts`). Erkannt wird der Rahmen an `details.riskFramework`, nicht am Titel. `riskFramework` ist ein geschlossenes Objekt mit genau den Slots `identificationAssessmentProcedure`, `treatmentProcedure`, `roles`, `criteria`, `appetite`, `acceptanceCriteria` und `identificationBasis`; jeder Slot ist `null` (nicht begonnen) oder ein geschlossenes Objekt mit optional `content`, `source` und `responsibility` in der Form der Kontexteinträge und der UUID-Liste `evidenceIds`. Nur die beiden Verfahrensslots tragen optional `anchoring`, nur `criteria` optional `referencePeriod`. `referencePeriod` hat die Form `P<n>Y`, `P<n>M`, `P<n>W` oder `P<n>D` mit einer ganzen Zahl `n` von 1 bis 9007199254740991 ohne führende Null; gemischte Einheiten werden abgelehnt und nicht umgerechnet. Jede ID in `evidenceIds` eines Slots steht ohne Rücksicht auf Groß- und Kleinschreibung auch in `evidenceIds` des Eintrags (Mengeninvariante).

`saveRiskFramework(scopeId, expectedSavedAt, item)` normalisiert die Texte, vergleicht `expectedSavedAt` in der Schreibtransaktion mit dem `savedAt` des Anwendungsbereichs, setzt `purpose` und `subjectTitle` und übernimmt `evidenceIds`, `conflictsWith` und `supersedes` des gespeicherten Eintrags; ein neuer Rahmen beginnt mit leeren Listen, Belege ordnen erst nach dem ersten Speichern die Beleg-Writer zu. `content`, `source`, `responsibility`, `reviewDueAt` und die übrigen Detailfelder wie `request`, `constraints` und `validity` stammen aus dem gespeicherten Eintrag (bei einem neuen Rahmen aus der Eingabe); aus der Eingabe stammt sonst nur `details.riskFramework`. Der Writer schreibt `savedAt` und `workspaceMeta.savedAt` fort. `saveScopeItem()` leitet einen Eintrag mit `details.riskFramework` an diesen Writer weiter und weist das Überschreiben eines Rahmeneintrags ohne `details.riskFramework` mit `WORKSPACE_SCOPE_INVALID` ab. Ein neuer Rahmen in einem Bereich mit aktivem Rahmen meldet `WORKSPACE_RISK_FRAMEWORK_EXISTS`; ein ungültiger Slot, ein ungültiger `referencePeriod` und eine Slot-Beleg-ID außerhalb des Eintrags melden `WORKSPACE_SCOPE_INVALID`. Entzieht `assignScopeEvidence()` dem Rahmeneintrag einen Beleg oder ersetzen `assignScopeEvidence()` und `addScopeEvidence()` Belege über `replaces`, entfernt dieselbe Transaktion die entzogenen IDs aus allen Slots; der neue Beleg kommt in keinen Slot.

`riskFrameworkMissing()` nennt fehlende Angaben als `riskFramework.<slot>` für einen nicht begonnenen Slot und sonst als `riskFramework.<slot>.<feld>`: `content` (auch bei einem bloßen Dateinamen: eine Zeile mit einer Dateiendung am Ende, die mit einem Buchstaben beginnt, auch mit Pfad, Versionspunkt oder Versionskomma, ohne Satzzeichen, Satzende oder Komma mit folgendem Leerraum davor und mit höchstens sechs Wörtern), `source.label`, `source.stand`, `responsibility.role`, `responsibility.party`, in den Verfahrensslots `anchoring` und `evidenceIds` und in `criteria` `referencePeriod`. `deriveScopeFoundations()` verwendet für den Rahmeneintrag nur diese Angaben. Die Editoransicht „Risikorahmen“ (`src/features/workspace/RiskFrameworkEditor.tsx`) zeigt den Zustand je Slot und gesamt aus diesen Angaben und den Belegbefunden der Slotbelege beziehungsweise des Eintrags und „Rahmenautorisierung: nicht nachgewiesen“. Ein gespeicherter Text mit Zeilenumbruch oder Wagenrücklauf erscheint in einem mehrzeiligen Feld; ein Feld, das sich nur in der Schreibweise der Umbrüche (CR, CRLF, LF) vom gespeicherten Wert unterscheidet, speichert diesen unverändert; jede andere Abweichung, auch ein entfernter Umbruch, ist eine Bearbeitung. Entzieht die Editoransicht dem Rahmen einen Beleg, entfernt sie die ID auch aus den Slots ihres Formularzustands und des offenen Entwurfs; andere Eingaben bleiben. Entfällt der Rahmen während der Belegauswahl, endet die Auswahl mit einem Hinweis, und der Entwurf behält seine Slotbelege. Belege mit gleichem sichtbarem Titel (Leerraum zusammengefasst) unterscheidet die Ansicht in Auswahl und Vergleich durch ihre vollständige `evidenceId`; eine verwaiste Referenz heißt „Verwaiste Referenz (ID ‹evidenceId›)“. Nach einem Speicherkonflikt zeigt sie unter „Aktueller Speicherstand“ den gespeicherten Rahmen je Slot mit Inhalt, Verankerung, Bezugszeitraum, Quelle, Zuständigkeit und den Titeln der Slotbelege neben der eigenen Eingabe; bei einem neuen Rahmen ist das ein inzwischen angelegter aktiver Rahmen des Bereichs. „Eingabe in vorhandenen Rahmen übertragen“ öffnet diesen Rahmen mit der eigenen Eingabe als Entwurf auf dem alten Vergleichsstand und zeigt sofort seinen Speicherstand daneben; gespeichert wird nichts. Ein durch `supersedes` ersetzter Rahmen gilt wie in der Übersicht nicht mehr als aktiv. „Als Vergleichsstand übernehmen“ erscheint erst, wenn der nachgelesene Bereich vorliegt und ein bestehender Rahmen darin noch aktiv ist beziehungsweise einem neuen Rahmen kein inzwischen angelegter gegenübersteht. `WORKSPACE_RISK_FRAMEWORK_EXISTS` meldet sie als eigenen Hinweis, dass bereits ein Risikorahmen besteht. Gesamt- und Verbundbackup tragen den Rahmen als Teil von `items`; der Einzel-OSCAL-Export enthält ihn nicht.

#### Belege der gemeinsamen Grundlagen

`evidence` ist der Belegindex eines Anwendungsbereichs (`src/domain/scopeEvidence.ts`). Eine Indexzeile hat `evidenceId` (zufällige UUID, im Bereich ohne Rücksicht auf die Schreibweise eindeutig), `title`, mindestens eines von `sourceVersion` und `issuedAt` (`YYYY-MM-DD`), `recordedAt` (Stempel der anlegenden Schreibtransaktion) und `target`. Ein Ziel `{ kind: "external", locator }` mit optionalem `checkedAt` ist ein Fundort als Text; die Zeile darf dann `unavailableReason` tragen. Ein Ziel `{ kind: "local-document", localId, stand }` mit optionalem `resourceUuid` bindet ein gespeichertes Dokument mit vollständigem `DocumentSnapshot`, dessen `rootType` in `OSCAL_ROOT_KEYS` steht. Die Zeile ist geschlossen; jeder Text ist getrimmt und NFC-normalisiert. `evidenceIds` eines Eintrags nennt die zugeordneten Indexzeilen; eine ID ohne Indexzeile ist eine verwaiste Referenz und bleibt gespeichert. Die Writer verwenden denselben Stempel und denselben Scope-Vergleich wie `saveScopeItem()`; jede Ablehnung ändert nichts, und keine Diagnose enthält Titel, Fundort oder IDs:

- `addScopeEvidence(scopeId, { savedAt, target? }, itemId, input, replaces?)` legt eine Indexzeile an und ordnet sie dem Eintrag zu; die in `replaces` genannten bisherigen Zuordnungen entzieht dieselbe Transaktion, die Indexzeilen bleiben. Bei lokalem Ziel vergleicht die Schreibtransaktion zusätzlich `savedAt` des Zieldokuments und seiner Verbundzeile mit `target`; eine Abweichung, ein gelöschtes Zieldokument und ein fehlendes `target` melden `WORKSPACE_SAVE_CONFLICT`. Den Stand berechnet der Prüfspur-Worker vor der Schreibtransaktion. Ein Zieldokument eines Verbunds, der nicht diesem Anwendungsbereich zugeordnet ist, ein `resourceUuid`, der in `back-matter.resources` nicht genau einmal vorkommt, und eine ungültige Zeile melden `WORKSPACE_EVIDENCE_INVALID`; fehlt dem Zieldokument eine Stempelangabe (`missingStandFields()`), meldet der Writer `WORKSPACE_EVIDENCE_STAND_INCOMPLETE`. Ein unbekannter Eintrag meldet `WORKSPACE_SCOPE_INVALID`.
- `assignScopeEvidence(scopeId, expectedSavedAt, itemId, evidenceId, assigned, target?, replaces?)` ordnet eine vorhandene Indexzeile einem Eintrag zu oder entzieht sie ihm; eine neue Zuordnung entzieht in derselben Transaktion die in `replaces` genannten bisherigen Zuordnungen, eine unveränderte Zuordnung schreibt nichts. Eine Zuordnung ohne Indexzeile oder auf eine Zeile mit `unavailableReason` meldet `WORKSPACE_EVIDENCE_INVALID`, auf ein gelöschtes Zieldokument `WORKSPACE_EVIDENCE_TARGET_MISSING`. Bei vorhandenem lokalem Zieldokument vergleicht die Schreibtransaktion zuerst `savedAt` des Zieldokuments und seiner Verbundzeile mit `target`; eine Abweichung und ein fehlendes `target` melden `WORKSPACE_SAVE_CONFLICT`, auch wenn das geänderte Ziel zusätzlich ungültig ist. Erst bei gleichen Stempeln melden ein Verbund außerhalb dieses Anwendungsbereichs und ein `resourceUuid`, der im Zieldokument nicht genau einmal vorkommt, `WORKSPACE_EVIDENCE_INVALID`. Ein überholter Beleg lässt sich zuordnen, solange sich sein Ziel seit der Lesung dieser Vergleichswerte nicht geändert hat. Eine verwaiste Referenz lässt sich entziehen.
- `removeScopeEvidence(scopeId, expectedSavedAt, evidenceId, 'remove-evidence')` verlangt das Bestätigungstoken (sonst `WORKSPACE_CONFIRMATION_REQUIRED`) und entfernt die Indexzeile; zugeordnete Einträge behalten die ID als verwaiste Referenz. Eine unbekannte `evidenceId` meldet `WORKSPACE_EVIDENCE_INVALID`.
- `refreshScopeEvidence(scopeId, { savedAt, target }, evidenceId)` bindet einen lokalen Beleg unter denselben Vergleichen wie die Neuanlage an den aktuellen Stand seines Zieldokuments; `recordedAt`, Titel und erklärter Quellenstand bleiben.

`listScopeEvidence()` liest jedes lokale Ziel in einer eigenen Lesetransaktion: `unresolved`, wenn Zieldokument oder Verbundzeile fehlen, die Verbundzeile einem anderen Anwendungsbereich zugeordnet ist oder `resourceUuid` nicht genau einmal vorkommt, `current` bei gleichem Stand nach `sameStand()`, sonst `stale` mit dem aktuellen Stempel. `current` und `stale` tragen die Vergleichswerte von Dokument und Verbund für `refreshScopeEvidence()` und `assignScopeEvidence()` sowie bei gebundener Ressource deren `title`. Der Content-Hash entsteht wie beim Anforderungspaket nur bei gleichem Stempel, je Lauf einmal je Dokument und `savedAt`. Jede Zeile nennt das geprüfte `target`; die Oberfläche ordnet einen gelesenen Stand nur einem Beleg mit demselben gebundenen Ziel und denselben Snapshotfeldern einschließlich Content-Hash zu (`evidenceStateKey()`), sonst gilt er als noch nicht gelesen. `listEvidenceCandidates(scopeId)` liefert die gespeicherten Dokumente der Verbünde dieses Anwendungsbereichs mit Stempelangaben, Vergleichswerten und den wählbaren Ressourcen aus `back-matter.resources` (UUID-Form, genau einmal vorhanden). Die Oberfläche leitet je Eintrag ein Statuswort ab (`evidenceLabel()`): „Nicht auflösbar“ bei verwaister Referenz, nicht auflösbarem lokalem Ziel oder `unavailableReason`, sonst „Überholt“ bei geändertem lokalem Ziel, sonst „Offen“ bei fehlenden Feldern oder einem lokalen Beleg, dessen Stand noch nicht gelesen ist, sonst „Extern referenziert“, wenn nur externe Belege zugeordnet sind, sonst „Erfasst“. Ein Fundort wird nie abgerufen und nie als Link dargestellt.

`deleteScope()` verlangt das Bestätigungstoken `delete-scope` und vergleicht in einer Transaktion den Stempel des Anwendungsbereichs, die vollständige Mitgliedermenge und den Stempel jedes Mitglieds. Ein fehlender Bereich oder ein abweichender Vergleichswert bricht mit `WORKSPACE_SAVE_CONFLICT` ab. Bei Erfolg löscht dieselbe Transaktion die Bereichszeile mit `items` und `evidence`, entfernt `scopeId` aus den zugeordneten Verbundzeilen und schreibt deren `savedAt` und `workspaceMeta.savedAt` fort. Die Verbünde behalten ihre IDs. Dokumente, Entwürfe, Bindungen, Prüfspur, Vergleichsbasis und bereits exportierte Dateien bleiben erhalten. Neue Gesamt- und Verbundsicherungen enthalten weder den gelöschten Bereich noch die aufgegebenen Zuordnungen.

Die Anwendungsbereichsübersicht öffnet die Löschbestätigung mit der Mitgliederzahl des angezeigten Bestands und setzt den Fokus auf „Abbrechen“. Bei Schreibsperre ist die Aktion deaktiviert. Nach einem Konflikt zeigt sie die Speichermeldung und liest die Bestandslisten neu. Nach erfolgreicher Löschung zeigt der Arbeitsbereich die Statusmeldung „Anwendungsbereich gelöscht.“.

Indizes gehören zu ihrem Store und werden mit ihm geschrieben. **Regelform statt Aufzählung:** Jede Operation, die eine Bindung anlegt, ändert oder entfernt, führt `bindings` in **derselben** Transaktion wie das betroffene Dokument — auch bei später hinzukommenden Operationen. Bricht eine Transaktion ab, gilt der Vorzustand; es gibt keine Teilübernahme.

Prüfpunkt, Workspace-Entscheidung und Freigabe prüfen `expectedSavedAt`, `expectedDraftSavedAt` und die erwartete Trail-Sequenz innerhalb derselben Transaktion, die sie schreiben. Ein Prüfpunkt ist für ein Dokument im Zustand `draft` oder mit gespeichertem Entwurf gesperrt (`REVIEW_CHECKPOINT_NOT_ALLOWED`). Eine Freigabe schreibt Aktion, Dokumentzeile und Trail-Zeile gemeinsam; fehlen Rolle oder Partei im Dokument oder sind sie mehrdeutig, bricht der Schreibvorgang mit dem ersten `REVIEW_*`-Befund vor jedem Schreibzugriff ab.

### Mengengrenzen und Quota

- Je Dokument gilt die Eingangsgrenze aus `src/domain/class2ImportLimits.mjs` (`maxBytes` 10 MiB, `maxDepth` 64, `maxNodes` 1 000 000). Der Speicher senkt sie nicht und hebt sie nicht an.
- Die Zahl gleichzeitig **gehaltener** `source`-Graphen im Arbeitsspeicher ist begrenzt; nicht angezeigte Dokumente werden entlassen und bei Bedarf neu geladen ([ADR-2](https://linear.app/grundschutz-plus-plus/issue/ADR-2)).
- Bei erschöpftem Browser-Quota bricht die Transaktion mit `WORKSPACE_QUOTA_EXCEEDED` ab. `estimate()` liefert `navigator.storage.estimate()` zur Darstellung durch die aufrufende Oberfläche; fehlt die Browserfunktion, liefert es `undefined`.
- Die Anwendung verdrängt und löscht keine gespeicherten Daten selbst. Sie ruft `navigator.storage.persist()` nicht auf; die Datenbank liegt im best-effort-Modus, in dem der Browser sie ohne Rückfrage entfernen kann, etwa bei Speicherknappheit oder nach browsereigenen Regeln für länger nicht genutzte Websites. Die Anwendung erkennt eine solche Entfernung nicht. Der Backup-Export ist die einzige Sicherung.

## 4. Dokumentzustände

`addDocument()` akzeptiert als fünftes Argument ein optionales `AbortSignal`. Ein Abbruch nach der Eingangsprüfung oder vor dem ersten Dokument-Schreibauftrag liefert `WORKSPACE_OPERATION_CANCELLED` und erhält den gespeicherten Bestand. Die gemeinsame Dateiaufnahme für Profile, SSPs und Assessment Results (`src/features/workspace/WorkspaceFileImport.tsx`) bricht dieses Signal beim Verlassen der Station oder beim Verbundwechsel ab; der Workspace meldet den bewussten Abbruch nicht als Speicherfehler.

Ein `profile` braucht mindestens einen `import`, ein `system-security-plan` braucht `import-profile`, `system-characteristics`, `system-implementation` und `control-implementation`. Es gibt kein gültiges leeres Profil; ein Gate, das nur „valide oder abgelehnt" kennt, blockierte jedes Authoring.

| Zustand | Bedeutung | Validierung |
| --- | --- | --- |
| `imported` | fremdes Dokument, gerade eingelesen | fail-closed, streng |
| `draft` | lokaler Entwurf in Arbeit | Unvollständigkeit zulässig, **nicht exportierbar** |
| `export-ready` | vollständig, exportfähig | voll validiert |

Ein Dokument ohne die Pflichtmetadaten aus §0 erreicht `export-ready` nicht.

Jede Dokumentzeile hält unabhängig vom Zustand die Klasse-2-Dokumentgrenzen und einen Root-Dispatch, dessen Root-Typ und OSCAL-Version mit `rootType` und `oscalVersion` des Envelopes übereinstimmen (`bindsEnvelopeSource()` in `src/adapters/workspaceDraftSource.ts`). `imported` und `export-ready` verlangen beim Aufnehmen und Speichern zusätzlich ein schemagültiges `source` über `importClass2OscalDocument()`, bei der Wiederherstellung über `processClass2OscalBytes()` (§11). `addDocument()` mit `draft` nimmt ein schemaungültiges Dokument auf, etwa ein Profil ohne `import`. `saveDocument()` und `replaceDocument()` prüfen gegen den wirksamen Zielzustand, also den übergebenen `state` oder den gespeicherten `documentState`; ein Wechsel aus `draft` in einen anderen Zustand verlangt ein schemagültiges `source`, sonst bricht `WORKSPACE_DOCUMENT_INVALID` vor dem Schreiben ab.

## 5. Identitäten

### Der Speicherschlüssel ist nie die Dokument-UUID

`localId` ist ein von der Anwendung vergebener, über die Lebensdauer des Dokuments stabiler Identifikator. Er wird nie exportiert und nie aus einem Dokument gelesen. Die Begründung ist zweistufig:

- Bei `catalog`, `profile`, `component-definition` und `mapping-collection` wechselt die Dokument-UUID beim fachlichen Schreibvorgang; als Primärschlüssel erzeugte sie je Änderung einen neuen Datensatz.
- Bei `system-security-plan`, `assessment-plan`, `assessment-results` und `plan-of-action-and-milestones` ist die UUID zwar stabil gemeint, aber als Klasse-2-Wert unvertraut: duplizierbar durch Kopieren, kollidierbar beim Re-Import, veränderbar durch den Nutzer.

### Root-UUID-Politik je Root-Modell

Verifiziert gegen alle acht Metaschemas im Tag [`v1.2.2`](https://github.com/usnistgov/OSCAL/tree/v1.2.2/src/metaschema) (siehe [Quellen](#quellen)).

| Root-Modell | Deklaration in v1.2.2 | Politik der Anwendung |
| --- | --- | --- |
| `catalog` | `identifier-persistence="change-on-write"` | **neu vergeben** beim fachlichen Schreibvorgang |
| `profile` | `identifier-persistence="change-on-write"` | **neu vergeben** beim fachlichen Schreibvorgang |
| `component-definition` | `identifier-persistence="change-on-write"` | **neu vergeben** beim fachlichen Schreibvorgang |
| `mapping-collection` | kein `prop`; Beschreibung: „This UUID should be changed when this document is revised." | **neu vergeben** beim fachlichen Schreibvorgang |
| `system-security-plan` | per-subject | **nie** neu vergeben |
| `assessment-plan` | per-subject | **nie** neu vergeben |
| `assessment-results` | per-subject | **nie** neu vergeben |
| `plan-of-action-and-milestones` | per-subject, Scope `instance` | **nie** neu vergeben |

Für die vier per-subject-Modelle ist dies eine **Normanforderung**: Ein Neuvergeben bräche die Zusage, dass die UUID dasselbe Subjekt über Revisionen hinweg identifiziert. Die Anwendung übernimmt die vorgefundene UUID unverändert; ist sie abwesend oder syntaktisch ungültig, wird das Dokument nicht als `export-ready` geführt, statt eine UUID zu erfinden. Der Neuvergabezeitpunkt der ersten vier ist der fachliche Schreibvorgang (§9), nicht das Autosave.

## 6. Zwei Versionsbegriffe

| Begriff | Ort | Gehört | Wird verändert durch |
| --- | --- | --- | --- |
| **OSCAL-Modellversion** | `source.<root>.metadata.oscal-version` | dem Dokument | nichts in diesem Vertrag |
| **Speicher-Schemaversion** | `envelope.storageSchemaVersion`, `workspaceMeta` | dem Werkzeug | Migration (§10) |

**Eine Speicher-Migration verändert die `oscal-version` eines Dokuments niemals.** Das ist die tragende Invariante dieses Vertrags und das Migrationsorakel aus §14.

### Dokumente unterschiedlicher OSCAL-Versionen nebeneinander

Der Arbeitsbereich hält Dokumente jeder OSCAL-Version unverändert nebeneinander; es findet **keine Vereinheitlichung** statt. Beim Laden wählt `resolveSchemaBinding({ rootType, oscalVersion })` aus [`oscalVersionMatrix.mjs`](../src/domain/oscalVersionMatrix.mjs) das gepinnte NIST-Schema — umgesetzt, ohne Fallback:

- `metadata.oscal-version` ist die alleinige Versionsautorität. `$schema` ist zulässig, wählt aber nie aus.
- Für eine unmögliche Kombination — etwa `mapping-collection` unterhalb 1.2.0 — wird fail-closed abgelehnt, weil für diese Kombination kein Schema existiert.

## 7. Referenzen und Bindungen

`import-profile`, `import-ssp` und `import-ap` tragen `href`-Werte. Die Abbildung eines `href` auf ein gespeichertes Dokument ist ein Projektkonstrukt.

**Die Bindung liegt explizit im Store `bindings`, getrennt vom Dokument.** Der `href`-Wert in `source` bleibt unverändert — andernfalls bräche der No-op-Round-trip aus ADR-2.

```
BindingTarget = { kind: 'local',   localId:    LocalId }
              | { kind: 'class-1', artifactKey: ArtifactKey }
```

Der zweite Zieltyp ist nötig, weil ein lokaler SSP mit `import-profile` typischerweise auf ein **öffentliches BSI-Profil** zeigt. Gespeichert wird der Verweis, nie der Inhalt. Verbindlich gilt:

- **Kein impliziter Auflösungsversuch.** Ohne gesetzte Bindung bleibt die Referenz im Verbundgraphen `not-evaluable`. `buildWorkspaceGraph()` in `src/domain/workspaceGraph.ts` verwendet ausschließlich Bindungen je `fromLocalId`, Referenz-Pointer und unverändertem `href`; absolute URIs bleiben `external` (siehe [OSCAL_VALIDATION.md](OSCAL_VALIDATION.md#dokumentgraph-eines-informationsverbunds)).
- **Kein Netzwerkfallback.** Ein `href` löst unter keinen Umständen einen Netzwerk- oder Dateizugriff aus.
- **Zeigt eine Bindung auf ein nicht vorhandenes Ziel**, ist das Ergebnis eine benannte, fail-closed Diagnose („Referenz nicht aufgelöst"). Kein Teilergebnis, kein stiller Leerwert.
- Bindungen sind gerichtet und werden bei Löschung **beider** Seiten entfernt. Lokale Ziele müssen existieren und dieselbe `verbundId` wie das Ausgangsdokument besitzen; anderenfalls meldet der Adapter `WORKSPACE_DOCUMENT_NOT_FOUND` oder `WORKSPACE_BINDING_CROSS_VERBUND`. `setBinding()` prüft den unveränderten `href` am angegebenen JSON Pointer; unterstützte Klasse-1-Ziele werden gegen das Quellregister geprüft.
- Für die Referenzauflösung gilt: Eine Bindung ist nur gültig, solange der Wert in `source` am `pointer` gleich ihrem gespeicherten `href` ist; bei Abweichung lautet das Auflösungsergebnis „Referenz nicht aufgelöst“: Die Verbundkante endet als `error` mit `OSCAL_WORKSPACE_BINDING_STALE`. `replaceDocument()`, `saveDocument()` ohne `changedBindings` und die Wiederherstellung erhalten auch solche Bindungen unverändert.

`src/domain/workspaceGraphContext.ts` klassifiziert Referenzen mit `createOscalReferenceClassifier()` aus `src/domain/referenceResolution.ts`, dem wiederverwendbaren Einstieg in den Klassifikationskern von `resolveOscalReference()`. Ein Fragment auf eine `back-matter.resource` erhält nur über eine explizite Bindung ein Dokumentziel; `rlinks` werden nicht verfolgt. `class1Artifacts` enthält ausschließlich bereits geladene, hashgeprüfte und im Quellregister unterstützte Artefakte. Der Graph führt keine Speicheroperation aus; transiente Resolutionsergebnisse stehen nur im Rückgabewert.

## 8. Übernahme aus dem Quellregister

### Lifecycle-Gate

**Referenzier- und übernehmbar sind ausschließlich Artefakte mit `lifecycle: 'supported'`** in [`sourceRegistry.mjs`](../src/domain/sourceRegistry.mjs). Artefakte mit `preview`, `draft` oder `blocked-by-upstream` werden nicht angeboten — fail-closed und gegen das Register prüfbar. Code-Grundlage: Nur `supported`-Artefakte werden materialisiert und durchlaufen die Laufzeit-Hashprüfung. Welche Artefakte diesen Zustand erreichen, entscheidet dieser Vertrag **nicht**; das ist Gegenstand der jeweiligen Modell-Issues.

### Zwei Operationen

**Referenzieren.** Das Artefakt bleibt Klasse 1 und dient als Bezugspunkt (`BindingTarget` mit `kind: 'class-1'`). Es wird **nichts kopiert**; die Hashkette bleibt unberührt.

**Übernehmen.** Der Nutzer verwendet ein öffentliches Artefakt als Ausgangspunkt für ein eigenes Dokument. Das erzeugt ein **neues Dokument**:

| Aspekt | Festlegung |
| --- | --- |
| Vertrauensklasse | zwingend `class-2-local-user` — Vertrauen vererbt sich nicht durch Verarbeitung (ADR-2 §10) |
| Root-UUID | **neu vergeben**, soweit das Root-Modell nach §5 `change-on-write` ist; die Übernahme ist ein fachlicher Schreibvorgang |
| `metadata.last-modified` | Zeitpunkt der Übernahme |
| Herkunft | `derivedFrom: { artifactKey, contentSha256, snapshotCommit }` im **Envelope** (Vorgabe ohne Umsetzung im Code) |

`derivedFrom` ist eine **Herkunftsangabe, kein Vertrauensnachweis**. Sie hebt die Vertrauensklasse nicht an, wird nie in ein exportiertes Dokument geschrieben und erzeugt keine Provenienzanzeige im Sinne von Klasse 1.

### Verhältnis zur Kopierregel

Verboten ist die Kopie mit **falscher** Provenienz. Eine Übernahme, die ihre Herkunft wahrheitsgemäß nennt und die Vertrauensklasse herabstuft, macht die Herkunft nachprüfbar, statt sie zu verschleiern.

## 9. Zeitstempel, Prüfspur und Freigabe

### Was als fachlicher Schreibvorgang gilt

`metadata.last-modified` ist definiert als „The date and time the document was last **stored for later retrieval**" — ein Speicherzeitpunkt, kein Bearbeitungszeitpunkt.

| Vorgang | `last-modified` | Root-UUID (change-on-write-Modelle) |
| --- | --- | --- |
| Explizites Speichern durch den Nutzer | **fortgeschrieben** | **neu vergeben** |
| Freigabe im Prüfablauf | **fortgeschrieben** | **neu vergeben** |
| Prüfpunkt oder Workspace-Entscheidung | unverändert | unverändert |
| Übernahme aus dem Quellregister (§8) | **fortgeschrieben** | **neu vergeben** |
| Autosave eines Entwurfs | unverändert | unverändert |
| Reine Serialisierung (Anzeige, Vorschau) | unverändert | unverändert |
| Speicher-Migration (§10) | unverändert | unverändert |

Für ein `system-security-plan` gelten dieselben Zeilen für `last-modified`; seine Root-UUID bleibt bei jedem Vorgang unverändert (§5). `commitSspSave()` in `src/domain/sspSave.ts` setzt `last-modified` nur, wenn sich der Inhalt gegenüber dem gespeicherten Stand ändert, und lässt die Root-UUID unberührt.

`createdAt` und `savedAt` im Envelope sind Werkzeugzeitstempel. Autosave schreibt `savedAt` im separaten Entwurf und in `workspaceMeta` fort; `documents.savedAt` bleibt dabei der Vergleichswert des expliziten Speicherns. Diese Zeitstempel sind kein Dokumentinhalt. Jede persistierte Änderung einschließlich neuer oder gelöschter Zeilen und reiner Prüfspur-/Baselineänderungen hebt `workspaceMeta.savedAt` monoton an; die Gesamt-Restorevorschau verwendet diesen Wert als globalen Zielvergleich.

### Prüfspur und Freigabe

`metadata.revisions` bleibt Dokumentinhalt; die Anwendung schreibt es nicht fort. Ein Revisionseintrag trägt nur `version`, keinen Dokumentinhalt und keine eigene `uuid`; die Anwendung behandelt ihn deshalb weder als Snapshot noch als Rollback-Ziel und sortiert die Liste nicht um.

Prüfpunkte und Workspace-Entscheidungen liegen im Store `reviewTrail`; beide Backup-Formate enthalten sie, der reine OSCAL-Dokumentexport enthält sie nicht. Die Spur speichert je Prüfpunkt Inhalts-Hash und strukturellen Diff, nicht den Dokumentinhalt; frühere Dokumentstände sind daraus nicht rekonstruierbar.

Eine Freigabe ist der einzige native Schreibvorgang des Prüfablaufs: Sie trägt eine Aktion vom Typ `approved` im System-Namespace `https://github.com/dfurater/Grundschutz-Navigator/ns/oscal/actions` in `metadata.actions` ein und ergänzt fehlende Rolle und Partei in `metadata.roles`/`metadata.parties`. System-Namespace und Typmenge sind Projektfestlegungen, kein NIST-Vokabular; `approved` ist der einzige Typ. Die Aktion braucht `uuid`, `type`, `system` und genau eine `responsible-parties`-Zeile mit `role-id` und mindestens einer `party-uuids`; die Rolle braucht `id` und `title`, die Partei `uuid`, `type` (hier `organization`) und `name`. Rollen, Parteien und Begründung sind damit im Dokument und im Export enthalten; eine Signatur oder Identitätsprüfung findet nicht statt.

### Portable Prozessentscheidung

`WorkspaceStore.saveProcessDecision()` hängt eine spezifische Aktion `approved` oder `withdrawn` unter `https://github.com/dfurater/Grundschutz-Navigator/ns/oscal/process-cia-actions` an die gespeicherte SSP-Quelle an. Die Aktion trägt Prozess-UUID, lückenlose Sequenz, Entscheidungszeit in UTC mit `Z`, Begründung und eine auflösbare `institution-management`-Zuweisung. UTC-Eingaben mit `+00:00` werden ohne Änderung der Sekundenpräzision zu `Z` normalisiert. Eine Freigabe bindet den Prozessstand durch `process-cia/3:sha-256:<hex>`; eine Rücknahme verweist auf die nach Sequenz letzte noch nicht zurückgenommene Freigabe desselben Prozesses. Auch überholte Freigaben können ausdrücklich zurückgenommen werden; eine Rücknahme reaktiviert keinen älteren Beleg. Vorhandene Aktionen bleiben erhalten.

Der Speicherpfad verlangt einen gespeicherten SSP ohne Entwurf und für eine Freigabe vollständigen Prozesskontext sowie drei effektive CIA-Werte mit Gründen. Die Freigabe berechnet den Hash vor dem Schreiben; eine Rücknahme benötigt keinen aktuellen Prozesshash. Schema-, Projekt- und Referenzprüfungen laufen vor dem Schreiben; Dokument- und Entwurfsvergleich sowie der vom Workspace-Zugang ergänzte Katalogguard laufen in der Schreibtransaktion. Workerfehler, Fristablauf, Vergleichskonflikt und Quota-Fehler hinterlassen keine Teilmutation. Die Aktion bleibt im OSCAL-Export und Backup erhalten; der Vorgang erzeugt keine `reviewTrail`-Zeile und keinen zusätzlichen Belegstore. Die Prozessprojektion und ihre Zustände stehen in `docs/ARCHITECTURE.md` unter „Prozessfreigabe und Übergabe“.

### Inhalts-Hash und Prüfstand

`DocumentSnapshot` bindet `rootType`, Root-`uuid`, `last-modified`, `version`, `oscal-version` und den Inhalts-Hash. `hashVersion: 1` heißt SHA-256 über `sorted-json/1`: Objektschlüssel sortiert, Arrays in Quellreihenfolge, `-0` erhalten; ausgenommen sind nur die Root-`uuid` und die Root-`last-modified`. Jede Änderung eines anderen Werts erzeugt einen anderen Hash. Ein Prüfstand gilt als überholt, sobald einer dieser sechs Werte vom gebundenen Stand abweicht oder der Editor ungespeicherte Eingaben hat.

Jeder Trail-Eintrag trägt den Root-Typ seines eigenen Stands. Ersetzt `replaceDocument()` ein Dokument durch eine andere Root unter derselben `localId`, bleiben die älteren Einträge mit ihrem bisherigen Root-Typ Historie; nur die Vergleichsbasis muss zur aktuellen Root passen. Sicherung und Wiederherstellung nehmen ausschließlich Stände mit `hashVersion: 1` und Algorithmus `sha-256` an; eine unbekannte Hash-Version oder ein unbekannter Algorithmus lässt das Bündel scheitern.

Die Speichergrenze prüft eine Freigabe unabhängig vom Aufrufer: Eine Freigabe in den Zustand `draft` meldet `REVIEW_APPROVAL_BLOCKED`, eine schemawidrige Quelle `REVIEW_APPROVAL_SCHEMA`. In beiden Fällen bleiben Dokument, Entwurf und Trail unverändert.

### Grenzen

Hash und Diff entstehen in `src/workers/reviewTrail.worker.ts` mit derselben Klasse-2-Eingangsgrenze wie der Import (10 MiB, Tiefe 64, 1 000 000 Knoten) und einer Frist von 15 000 ms. Ein Fehlschlag oder Fristablauf schreibt nichts (`REVIEW_TRAIL_WORK_FAILED`); einen Rückfall auf Berechnung im Hauptthread gibt es nicht. Ein Diff führt höchstens `DOCUMENT_DIFF_MAX_ENTRIES` (5 000) Einträge und `DOCUMENT_DIFF_MAX_BYTES` (1 MiB); darüber setzt er `truncated`. Die Einträge nennen Pfad, Art (`added`/`removed`/`changed`) und Wertart, keinen Inhalt. Die Vergleichsbasis ist die Quellkopie des letzten Prüfpunkts, nicht eine Sammlung aller Stände; ein ersetztes Dokument verwirft sie.

`metadata.version` ist die **Dokumentversion des Autors** und wird von der Anwendung nicht automatisch fortgeschrieben. Der Store `toolHistory` wird nicht angelegt.

## 10. Migration der Speicherstruktur

### Richtung und Invarianten

Migration ist **ausschließlich vorwärts**. Eine Rückwärtsmigration findet nicht statt. Über jede Migration hinweg gelten unverändert:

1. `source` — bitgleich in seiner kanonischen Serialisierung
2. `source.<root>.metadata.oscal-version`
3. `source.<root>.uuid`
4. `source.<root>.metadata.last-modified`
5. `localId`

Verändert werden dürfen ausschließlich `storageSchemaVersion` und die Speicherstruktur um `source` herum.

### Teilfehler

`src/adapters/workspaceMigration.ts` liest und prüft alle Stores der Zielversion zeilenweise per IndexedDB-Cursor. Der gemeinsame Strukturprüfer aus `src/adapters/workspaceBackupStructure.ts` hält Kennungen, Verbundzuordnungen und Bindungsschlüssel für die Querreferenz- und Duplikatprüfung; `source`-Graphen werden nur je Datensatz verarbeitet. Nach vollständiger Prüfung schreiben Cursor die Speicher-Schemaversionen der Dokumente und Metadaten jeweils einzeln und warten vor dem nächsten Datensatz auf den Schreibabschluss.

Eine Migration läuft in genau einer `versionchange`-Transaktion. Schlägt ein Datensatz fehl, wird die **gesamte** Migration abgebrochen; der Vorzustand bleibt bestehen. Ein nicht deutbarer Datensatz wird **nicht stillschweigend verworfen und nicht geraten**: Er lässt die Migration erklärbar scheitern. `WorkspaceStore.open()` meldet `WORKSPACE_MIGRATION_FAILED`; `WorkspaceStore.exportRecoveryBackup()` liefert den unveränderten Vorzustand als Rettungsexport im Format aus §11. Ein normaler Store wird in diesem Zustand nicht geöffnet.

### Unbekannte neuere Speicher-Schemaversion

Trägt ein Arbeitsbereich eine höhere `storageSchemaVersion` als die geladene Anwendung (älterer Tab, Rollback), gilt:

- **Schreibsperre.** Kein Schreiben, keine Rückwärtsmigration, keine Interpretation unbekannter Strukturen.
- **Lesen und Backup-Export bleiben verfügbar.** Ein Export reicht unbekannte Felder verlustfrei durch, ohne sie zu deuten. `WorkspaceStore` löst die bekannten Stores erst bei der jeweiligen Operation auf; fehlt einer davon im neueren Schema, öffnet `WorkspaceStore.open()` die Datenbank, eine Leseoperation auf dem fehlenden Store meldet `WORKSPACE_SCHEMA_NEWER`, und der Gesamtexport bleibt verfügbar. Bei einer neueren Datenbankversion trägt das Gesamt-Backup die Datenbankversion als `storageSchemaVersion`; `workspaceMeta` wird unabhängig von Schlüsselform und Versionsfeldern unverändert exportiert. Für die aktuelle Datenbankversion verlangt der Gesamtexport die bekannte Metazeile mit ganzzahliger, positiver `storageSchemaVersion`.
- Der Nutzer erhält eine Meldung mit Handlungsempfehlung.

## 11. Export, Backup und Wiederherstellung

Der Speicher bietet Gesamt-Backups und Verbund-Backups. Der fachliche Dokumentexport verwendet reines OSCAL-JSON (§4); die Backup-Bündel verwenden die folgenden Projektformate:

| Format | Inhalt | Zweck |
| --- | --- | --- |
| **Dokumentexport** | reines OSCAL-JSON, **kein** Envelope-Feld, keine Bindung, kein `derivedFrom` | Interoperabilität mit anderen OSCAL-Werkzeugen |
| **Arbeitsbereich-Backup** | projekteigenes JSON-Bündel mit `format: "gspp-workspace"`, `methodikScopes`, Verbünden, Envelopes, Entwürfen, Bindungen, Prüfspur, Vergleichsbasis, `workspaceMeta` und `storageSchemaVersion` | Wiederherstellung in dieser Anwendung |
| **Verbund-Backup** | projekteigenes JSON-Bündel mit `format: "gspp-workspace-verbund"`, `storageSchemaVersion`, genau einem Eintrag in `verbuende`, in `methodikScopes` der Zeile seines Anwendungsbereichs oder keiner, und dessen Dokumenten, Entwürfen, Bindungen, Prüfspur und Vergleichsbasis; ohne `workspaceMeta` | Wiederherstellung eines einzelnen Informationsverbunds |

Was das Werkzeug als Dokument verlässt, ist gültiges OSCAL. Das Bündel ist ausdrücklich **kein** OSCAL-Dokument. Verbindlich:

- Ein Dokumentexport ist nur aus `export-ready` möglich (§4).
- **No-op-Round-trip:** Export eines unveränderten Dokuments ergibt semantische Gleichheit zum Import; `uuid` und `last-modified` bleiben unverändert.
- `previewRestoreBackup(bytes)` und `previewRestoreVerbundBackup(bytes)` prüfen das vollständige Bündel vor der schreibenden Transaktion: fatales UTF-8, Duplicate-Member-Scanner, geschlossene Bündelform, UUIDs, Zeitstempel, eindeutige Schlüssel, Verbundnamen mit mindestens einem Nicht-Leerzeichen, Verbundzugehörigkeit und Bindungsziele. Der Gesamt-Restore akzeptiert Speicherversionen 2 bis 11. Bündel der Versionen 2 und 3 erhalten beim Einlesen eine leere Scope-Liste. Der Verbund-Restore akzeptiert Speicherversionen 3 bis 11. `adoptionOrigins` in Entwurfszeilen ist erst in Version 8 zulässig. `requirementPackage` ist erst in Version 5 zulässig; die Bündelform verlangt eine eindeutige `packageId`, einen vollständigen Stand mit Root-Typ `profile` oder `catalog`, einen ersten Pin `local` mit derselben `localId` und demselben Stand und höchstens einen vollständigen `class-1`-Pin, dessen `artifactKey` die Schlüsselgrammatik erfüllt. Ein Baselinedokument darf im Bündel fehlen, aber nicht zu einem anderen Verbund gehören. Verbundzeilen tragen kein Versionsfeld. Beide Wiederherstellungen rechnen jede Vergleichsbasis im Backup-Worker aus ihrer Quelle nach und vergleichen den vollständigen Stand einschließlich Content-Hash; eine Abweichung meldet `WORKSPACE_BACKUP_INVALID`, ein Rechenfehler `WORKSPACE_BACKUP_WORKER_FAILURE`. Für die Prüfspur gilt: Trail-Sequenzen steigen je Dokument, jeder `stand` gehört zu seinem Dokument, ein Diff verweist nur auf einen früheren Prüfpunkt desselben Dokuments, und jede Vergleichsbasis gehört zu einem enthaltenen Prüfpunkt. Gespeicherte Artefaktschlüssel und Herkunftsverweise bleiben unabhängig vom aktuellen Register-Lifecycle erhalten; die Wiederherstellung prüft ihre Schlüsselgrammatik und löst keine Referenz auf. `setBinding()` lässt für neue Klasse-1-Bindungen ausschließlich aktuell unterstützte Artefakte zu. Jedes `source` in `documents` mit einem anderen Zustand als `draft` durchläuft im Backup-Worker `processClass2OscalBytes()`; Dokumentzeilen im Zustand `draft` durchlaufen `bindsEnvelopeSource()` (§4), Zeilen in `drafts` die Ressourcen- und Objektgraphgrenzen. Ein Verstoß meldet `WORKSPACE_BACKUP_DOCUMENT_REJECTED` beziehungsweise `WORKSPACE_BACKUP_RESOURCE_REJECTED`. Ein Bündel mit höherer `storageSchemaVersion` wird vollständig abgelehnt.
- Der Gesamtexport ab v4 enthält alle Anwendungsbereiche in `methodikScopes`. Jeder Eintrag hat eine eindeutige UUID, einen nichtleeren Namen, gültige Zeitstempel, ein `evidence`, ein `items` und höchstens 10 MiB serialisiertes UTF-8. Bis Version 5 ist `items` leer; in Version 6 enthält es höchstens einen Abgrenzungseintrag in der geschlossenen Form aus §3; ab Version 7 enthält es Abgrenzung und Kontexteinträge in der geschlossenen Form aus §3 und erfüllt deren Querregeln. Eine unbekannte Kategorie, ein Fremdfeld, eine doppelte `itemId`, auch in anderer Schreibweise, ein zweiter aktiver Eintrag einer Singleton-Kategorie, ein zyklisches `supersedes`, bis Version 8 ein nichtleeres `evidenceIds` oder `evidence`, ab Version 9 eine Indexzeile außerhalb der geschlossenen Form aus §3, bis Version 9 ein Rolleneintrag mit `designation`, bis Version 10 ein `details.riskFramework`, ab Version 11 ein Risikorahmen außerhalb der geschlossenen Form aus §3, etwa mit fehlendem oder zusätzlichem Slotnamen oder ungültigem `referencePeriod`, oder mit einer Slot-Beleg-ID, die nicht in `evidenceIds` des Eintrags steht, ein zweiter aktiver Risikorahmen, eine doppelte `evidenceId` auch in anderer Schreibweise oder ein `evidenceIds` mit Nicht-UUID oder Duplikat und eine Scopezeile über 10 MiB machen das Bündel ungültig. Ein Zieldokument eines lokalen Belegs und die Indexzeile einer zugeordneten ID dürfen im Bündel fehlen; nach der Wiederherstellung zeigt der Eintrag „Nicht auflösbar“. Ein externer Beleg trägt im Bündel nur seine Textangaben. Jede vorhandene `scopeId` einer Verbundzeile verweist auf einen Eintrag desselben Bündels. Der Verbundexport ab v4 enthält die optionale `scopeId` in der Verbundzeile und in `methodikScopes` genau dann die vollständige Zeile dieses Anwendungsbereichs, wenn `scopeId` gesetzt ist, sonst ein leeres Array; andere Verbünde desselben Anwendungsbereichs liest er nicht. Die Bündelform eines Verbundbündels ab v4 verlangt eine Scopezeile mit der `scopeId` der Verbundzeile, wenn diese zugeordnet ist, und verbietet eine Scopezeile bei einem unzugeordneten Verbund; ohne Zuordnung darf das Feld fehlen, ein vorhandener Wert muss ein Array sein. v3-Verbundbündel tragen weder `scopeId` noch `methodikScopes`.
- Die Gesamtvorschau liest nach der Dateiprüfung `{ databaseId, storageSchemaVersion, savedAt }` aus `workspaceMeta` sowie je Store die Zeilenanzahl von Datei und Ziel in einer konsistenten Lesetransaktion. Das Ergebnis enthält `kind: 'workspace'`, das geprüfte Bündel, `target` und `counts`; der gesamte Ergebnisgraph ist eingefroren. `restoreBackup(preview)` akzeptiert ausschließlich das Originalobjekt aus derselben `WorkspaceStore`-Instanz, sonst `WORKSPACE_CONFIRMATION_REQUIRED` ohne Schreibzugriff. Dateibytes werden bei der Bestätigung nicht erneut gelesen; eine andere Datei erfordert eine neue Vorschau. In der Schreibtransaktion vergleicht der Restore vor dem ersten Löschen die Ziel-ID, beide Versionswerte (native Datenbank und Metazeile) und den Metazeitstempel. Eine Abweichung meldet `WORKSPACE_SAVE_CONFLICT` und erhält den vollständigen Zielbestand. Erfolgreicher Ersatz schreibt alle acht Stores atomar und erhält die `databaseId` des Ziels; die Datei-ID ersetzt sie nicht. Auch der Verbund-Restore erhält die Ziel-ID.
- `exportVerbundBackup(verbundId)` liest in einer Transaktion genau einen Verbund mit seinen Dokumenten, Entwürfen, Bindungen, Prüfspurzeilen und Vergleichsbasen. Eine unbekannte ID meldet `WORKSPACE_VERBUND_NOT_FOUND`. Der partitionierte Export benötigt ein bekanntes Speicherschema; bei einer neueren Datenbank- oder Metaversion meldet er `WORKSPACE_SCHEMA_NEWER`. Der Gesamtexport erhält unbekannte Stores ohne Interpretation.
- `previewRestoreVerbundBackup(bytes)` verwendet denselben Worker und dieselben Quellenprüfungen wie die Gesamtvorschau. Eine konsistente Lesetransaktion liefert `kind: 'verbund'`, das geprüfte Bündel, Name und `verbundId` des Dateiverbunds, den vorhandenen Zielverbund unter `existingVerbund` oder `null`, je Store die Datei-/Zielzeilenanzahl unter `counts` und den Vergleichssatz `target`. Dieser enthält `databaseId`, `storageSchemaVersion` und die native Datenbankversion, `savedAt` der Zielverbundzeile oder `null`, die vollständige Zieldokumentmenge mit je `localId`, `savedAt`, Entwurfsstempel oder `null`, höchster Trail-Sequenz oder `null` und Baseline-Sequenz oder `null` sowie unter `scope` die Zielzeile des Anwendungsbereichs aus der Datei oder `null`. Dazu gehören auch Dokumente, die das Bündel nicht enthält und die der Restore löschen würde. Das Feld `scope` der Vorschau trägt den Zustand des Anwendungsbereichs nach Restoreregel R2 ([ADR-14](https://linear.app/grundschutz-plus-plus/issue/ADR-14) Entscheidung 2): `kept` mit Zielzeile, Dateizeile und `assigns` (Zielverbund fehlt), wenn die Zielzeile mit der `scopeId` der Datei besteht; `created` mit der Dateizeile, wenn sie fehlt; `none`, wenn Datei und Zielverbund unzugeordnet sind; `conflict` mit den Zeilen von Ziel und Datei oder `null`, wenn ein vorhandener Zielverbund eine andere oder fehlende Zuordnung trägt, auch zugeordnet gegenüber unzugeordnet und ein v3-Bündel gegenüber einem zugeordneten Zielverbund. Der Leser sammelt per Cursor nur `localId` und `savedAt` der Zieldokumente und sortiert diese Metadaten; die Kollisionsprüfung lädt vorhandene Dokumente einzeln. `workspaceMeta.savedAt` ist kein Konkurrenzwert dieses partitionierten Vergleichs. Gehört eine Datei-`localId` einem anderen Verbund, meldet bereits die Vorschau `WORKSPACE_BACKUP_CONFLICT` ohne Schreibzugriff. Dasselbe gilt, wenn ein vorhandener Zielverbund ein anderes `requirementPackage` trägt als die Dateizeile, verglichen als vollständiges Plain JSON mit sortierten Schlüsseln einschließlich `packageId`, Baseline und Pins, auch bei gleicher `packageId` mit anderer Baseline und bei Paket gegenüber keinem Paket, und wenn ein anderer Verbund des Ziels die `packageId` der Datei trägt oder ein Paket mit derselben Baseline-`localId`, auch wenn dieses Dokument fehlt. Ebenso abgelehnt wird ein Bündel, dessen nicht mitgeführte Baseline-`localId` im Ziel einem Dokument eines anderen Verbunds gehört, und ein Bündel mit einem Dokument, auf dessen `localId` das Paket eines anderen Zielverbunds verweist (`src/adapters/workspaceRestorePackage.ts`). Ein Bündel ohne Paketfeld bleibt gegen einen Zielverbund ohne Paket wiederherstellbar.
- `previewRestore(bytes)` prüft eine Datei beider Arten im Backup-Worker mit der Anfrageart `any`. Nach der Eingangs- und Objektgraphprüfung wählt `adoptAnyBackup()` (`src/adapters/workspaceBackupStructure.ts`) anhand von `format` den geschlossenen Validator der Gesamt- oder Verbundsicherung; danach folgen dieselben Dokument-, Entwurfs- und Baselineprüfungen. Ein anderer `format`-Wert, eine andere Speicherversion und eine ungültige Bündelform melden `WORKSPACE_BACKUP_INVALID`. Der Store liest anschließend die Gesamt- oder Verbundvorschau wie `previewRestoreBackup(bytes)` beziehungsweise `previewRestoreVerbundBackup(bytes)`; `kind` der Vorschau bestimmt den Bestätigungsweg. Dateiname, Endung und MIME-Typ gehen nicht in die Prüfung ein.
- `restoreVerbundBackup(preview)` akzeptiert ausschließlich die eingefrorene Originalvorschau derselben Store-Instanz. Kopien, fehlende Vorschauen und die Vorschau der anderen Restoreart melden bei beiden Restoremethoden `WORKSPACE_CONFIRMATION_REQUIRED` ohne Schreibzugriff. Die Bestätigung liest keine Dateibytes erneut. Innerhalb einer Schreibtransaktion prüft sie den vollständigen Vergleichssatz und Dokument-ID-Kollisionen vor dem ersten Löschen erneut. Ein abweichender Zielstand, eine geänderte Datenbankidentität oder Version meldet `WORKSPACE_SAVE_CONFLICT`; eine Dokumentkollision und der Scope-Zustand `conflict` melden `WORKSPACE_BACKUP_CONFLICT`, ohne Zuordnung oder Bestand zu ändern. Eine Umbenennung des Anwendungsbereichs oder eine Änderung seiner Mitgliedschaft schreibt das `savedAt` der Scopezeile fort und invalidiert die Vorschau. Ein fehlender Zielverbund ist als erwartete Abwesenheit gebunden. Neue oder fehlende Zieldokumente, Autosaves, Dokument-/Bindungsänderungen, Umbenennung, Checkpoints und Entscheidungen im Zielbereich invalidieren die Vorschau. Änderungen anderer Verbünde lassen sie gültig, sofern keine neue Kollision entsteht. Ein zwischenzeitlicher Restore invalidiert sie, sobald er einen Zielvergleichswert ändert. Gültige Bestätigung ersetzt den Verbund gleicher `verbundId` oder legt ihn an; Dokumente, Entwürfe, Bindungen, Prüfspur und Vergleichsbasis werden atomar ersetzt, andere Verbünde bleiben unverändert. Bei `kept` übernimmt der Restore die mitgeführte Scopezeile nicht; die Zielzeile bleibt unverändert, außer der Verbund tritt neu bei (`assigns`), dann erhält ihr `savedAt` den Restore-Stempel und sie führt kein `backupSavedAt`; beide Exporte geben den Restore-Stempel als ihr `savedAt` aus. Läge dieser Stempel bei `9999-12-31T23:59:59.999Z`, meldet der Restore vor der ersten Änderung `WORKSPACE_TIMESTAMP_EXHAUSTED`. Bei `created` legt er die Dateizeile mit derselben `scopeId` an; verweist ein lokaler Beleg dieser Zeile auf ein vorhandenes Dokument eines anderen Verbunds, melden Vorschau und Bestätigung `WORKSPACE_BACKUP_CONFLICT` ohne Schreibzugriff, ein im Ziel fehlendes Zieldokument bleibt zulässig. Beide Vorschau-Einstiegspunkte lehnen das jeweils andere Bündelformat ab. Ein Verbund-Bündel mit mehreren Verbünden oder mit `workspaceMeta` wird ebenfalls abgelehnt.
- Beide Wiederherstellungen schreiben in `savedAt` jeder wiederhergestellten Verbund-, Dokument- und Entwurfszeile und in `workspaceMeta.savedAt` denselben frischen Stempel `V`. Der Gesamt-Restore verwendet denselben Stempel auch für die Scopezeilen, der Verbund-Restore für eine angelegte Scopezeile und für die Zielzeile eines Anwendungsbereichs, dem der Verbund neu beitritt. Er liegt mindestens eine Millisekunde nach dem bisherigen `workspaceMeta.savedAt` und nach jedem `savedAt` der Scope-, Verbund-, Dokument- und Entwurfszeilen des Bündels; das `savedAt` der Metazeile des Bündels zählt nicht mit. Den `savedAt`-Wert, den das Bündel für eine Scope-, Verbund-, Dokument- oder Entwurfszeile trägt, bewahrt die Zeile unter `backupSavedAt`; beide Bündel-Exporte geben ihn wieder als `savedAt` aus und lassen das Feld weg. Ein Export nach unverändertem Restore erhält die Dateistempel der wiederhergestellten Zeilen und schreibt beim Gesamt-Bündel den Live-Metazeitstempel und die Ziel-`databaseId`. Jedes echte Schreiben einer Zeile setzt `savedAt` auf den Schreibstempel und führt kein `backupSavedAt` mit. `renameVerbund()` entfernt beim Umbenennen `backupSavedAt`, sodass beide Exportarten den neuen Änderungsstempel ausgeben. Danach passt weder ein vor der Wiederherstellung vergebener Vergleichswert noch ein im Bündel mitgeführter Wert auf eine wiederhergestellte Zeile. Die Bündelform akzeptiert `backupSavedAt` auf Scope-, Verbund-, Dokument- und Entwurfszeilen als Zeitstempel; ein mitgeführter Wert wird ignoriert und durch den Wert ersetzt, den das Bündel als `savedAt` der Zeile trägt. Läge `V` nach dem Jahr 9999, lehnt die Wiederherstellung das Bündel mit `WORKSPACE_BACKUP_INVALID` ab. Der Stempel einer Schreibtransaktion liegt höchstens bei `9999-12-31T23:59:59.998Z`; die letzte Millisekunde des Jahres 9999 steht nur `V` zu, und zwar in `workspaceMeta.savedAt` und in Zeilen, die ihren Dateiwert unter `backupSavedAt` bewahren. Läge ein Schreibstempel später, bricht die Transaktion mit `WORKSPACE_TIMESTAMP_EXHAUSTED` ab; der gespeicherte Bestand bleibt unverändert und exportierbar. Jeder exportierte Zeilenwert liegt damit höchstens bei `9999-12-31T23:59:59.998Z`, und ein wiederherstellbares Bündel lässt sich in einer Datenbank einlesen, deren `workspaceMeta.savedAt` vor `9999-12-31T23:59:59.999Z` liegt.
- `WORKSPACE_BACKUP_MAX_BYTES` beträgt 32 MiB (33 554 432 Bytes) je Gesamt- oder Verbund-Bündel. Die Prüfung greift vor Transferkopie und Worker-Erzeugung. Bündel über dieser Grenze werden nicht eingelesen. Für das gesamte Bündel gelten die Bytegrenze und 1 000 000 Knoten einschließlich Rahmen und aller `source`-Graphen. Jedes Dokument und jeder Entwurf behält separat die Grenzen von 10 MiB, Tiefe 64 und 4 MiB dekodierter Back-matter-base64-Summe. Tiefe und base64-Summe beginnen bei jedem `source` neu. Der Duplicate-Member-Scanner erlaubt mit `WORKSPACE_BACKUP_FRAME_DEPTH` drei zusätzliche Rahmenebenen, insgesamt Tiefe 67. Der Backup-Worker endet nach spätestens `WORKSPACE_BACKUP_WORKER_TIMEOUT_MS` (120 000 ms). Er überträgt ein geprüftes Bündel mit dem quittierten Fragmentprotokoll des OSCAL-Imports (`src/domain/oscalImportTransport.ts`, [OSCAL_VALIDATION.md](./OSCAL_VALIDATION.md)) an den Hauptthread: höchstens 256 Operationen und 32 768 UTF-16-Codeeinheiten je Fragment, ein unquittiertes Fragment zur Zeit. `src/adapters/workspaceBackup.ts` dekodiert mit den Bündelgrenzen (1 000 000 Knoten, Tiefe 67, `WORKSPACE_BACKUP_MAX_BYTES` Codeeinheiten) und prüft nach dem Abschluss die geschlossene Bündelform. Der Worker überträgt die geprüfte Bündelhülle unverändert. Protokollverletzungen, fremde Origins, Worker-Fehler und Timeout melden `WORKSPACE_BACKUP_WORKER_FAILURE`; von einer Ablehnung im Worker übernimmt der Hauptthread nur einen zugelassenen Diagnosecode.
- `src/adapters/workspaceBackup.heap.node.test.ts` misst ein objektdichtes Bündel bei gleichzeitig ausgeschöpfter Byte- und Knotengrenze mit fünf GC-bereinigten Samples des gehaltenen Ergebnisgraphen; die Messung erfasst weder den transienten Spitzenheap noch den Gesamtspeicher mehrerer Browser-Worker. Der Gesamtexport liest einen konsistenten Snapshot aller Stores und erhält unbekannte Felder und zusätzliche Stores neuerer Speicherversionen ohne Interpretation. Liegt der Primärschlüssel eines Stores nicht im Datensatz, schreibt der Gesamtexport dessen Schlüssel in Lesereihenfolge zusätzlich unter `outOfLineKeys.<Store>`. Datumsschlüssel stehen dort als `{ "date": "<ISO-Zeitpunkt>" }`, Binärschlüssel als `{ "binary": "<Base64>" }`, die Zahlenschlüssel `Infinity` und `-Infinity` als `{ "number": "Infinity" }` bzw. `{ "number": "-Infinity" }`, zusammengesetzte Schlüssel als Array dieser Formen. Heißt ein Store `format`, `storageSchemaVersion` oder `outOfLineKeys`, meldet der Gesamtexport `WORKSPACE_SCHEMA_INVALID`. Für die aktuelle Speicherversion prüfen beide Exportwege Gesamtbytes, Gesamtknoten, die getrennten `source`-Grenzen und die Bündelform vor einer erfolgreichen Rückgabe. Die Knotenprüfung startet mit den Rahmenknoten des Bündels und zählt die Knoten jeder Zeile vor deren Serialisierung; überschreitet das Budget die Gesamtgrenze von 1 000 000 Knoten, wird die auslösende Zeile nicht mehr serialisiert und das Einsammeln endet. Eine inkonsistente Bündelform meldet `WORKSPACE_BACKUP_INVALID`. Eine Ressourcenüberschreitung meldet `WORKSPACE_BACKUP_LIMIT_EXCEEDED`; die gespeicherten Daten bleiben erhalten. Ein Gesamtbestand über der Bündelgrenze lässt sich verbundweise sichern, wenn jeder einzelne Verbund in die Grenzen passt. Ein einzelner zu großer Verbund lässt sich über diese Schnittstellen nicht vollständig sichern. `serializeWorkspaceJson()` erhält negative Null als `-0`-Zahlentoken. Nicht endliche Zahlen werden bei Speicherung und Wiederherstellung mit redigierten Diagnosen abgelehnt.
- Die Übersicht `/informationsverbuende` bietet „Sicherung wiederherstellen…“, bei Schreibsperre deaktiviert, und je Verbundzeile „Sichern“. Der Gesamtexport heißt `informationsverbuende-sicherung-<Datum>.json`, der Verbundexport `informationsverbund-sicherung-<Datum>.json`; die Dateinamen enthalten weder Verbund- noch Bereichsnamen. Die Zeilenaktion heißt bei einem unzugeordneten Verbund „Sichern“, bei einem zugeordneten „Sichern…“ (zugänglicher Name „‹Verbund› sichern…“). Die Zeilenaktion und „Vorher sichern“ im Prüfblatt einer Verbundsicherung exportieren über `useVerbundExport()` (`src/features/workspace/VerbundExportDialog.tsx`) und erstellen zuerst die Verbundsicherung. Führt die erstellte Datei keine Scopezeile mit, startet der Download sofort. Führt sie eine mit, öffnet sich der Dialog `VerbundExportDialog` und nennt aus dieser Datei Informationsverbund mit Dokumentzahl, Anwendungsbereich mit „gemeinsame Daten werden mitgesichert“, „Nicht enthalten: Andere Informationsverbünde“ und den Dateinamen; „Sicherung herunterladen“ lädt genau diese Datei. Der Fokus beginnt auf „Sicherung herunterladen“; Abbrechen, Escape und der Download geben ihn an den auslösenden Knopf zurück. Eine Statusregion der Übersicht wird vor jedem Verbundexport geleert und meldet nach dem Download „Download gestartet“. Im Prüfblatt ist die Bestätigung gesperrt, solange „Vorher sichern“ die Sicherung erstellt; nach dem Download meldet „Vorher sichern“ „Download gestartet“; eine Sicherung, deren Erstellung erst nach einem Dateiwechsel endet, verwirft es ohne Dialog und Download, und ein beim Dateiwechsel offener Dialog schließt sich ohne Download. Ist der Zeilenknopf nach dem Erstellen nicht mehr im Dokument oder liegt er in einem `inert`- oder `hidden`-Bereich, weil eine modale Ebene oder das Prüfblatt offen ist, verwirft die Zeilenaktion die Sicherung ohne Dialog und Download. Ein beim Öffnen des Prüfblatts noch offener Dialog der Zeilenaktion schließt sich ohne Download. Im Prüfblatt zeigt die Verbundvorschau nach „Ziel“ die Zeile „Anwendungsbereich“: „‹Name› · bleibt unverändert“, bei fehlendem Zielverbund ergänzt um „· Verbund wird zugeordnet“, darunter „In der Datei: „‹Name›“ · Stand ‹Datum› · wird nicht übernommen“; „‹Name› · wird angelegt“; ohne Zuordnung „keiner“. Beim Scope-Zustand `conflict` zeigt sie „Zuordnung heute“, „Zuordnung in der Datei“ und die Meldung „Zuordnung weicht ab“ und bietet nur „Abbrechen“ und „Andere Datei…“. Die Ergebnismeldung nennt einen angelegten Anwendungsbereich. Das Prüfblatt `src/features/workspace/RestoreSheet.tsx` ist Ansichtszustand der Übersicht ohne eigene Route und ohne Organisationsnamen im Seitentitel. Vor der Vorschau ruft es `flushAutosaves()` auf; ein Fehlschlag stoppt den Ablauf. Danach wartet es laufende Anlagen und Umbenennungen von Anwendungsbereichen sowie laufende Verbundumbenennungen und Verbundanlagen im Anwendungsbereich ab und zeigt die offenen Umbenennungen (`renameDrafts` und die geöffneten Umbenennen-Formulare der Übersichtszeilen), beim Gesamt-Restore zusätzlich offene Namensentwürfe aus `scopeDrafts` für Bereichsumbenennungen, Bereichsanlagen und begonnene Verbundanlagen in einem Bereich sowie Abgrenzungsentwürfe aus `boundaryDrafts`, deren Eingabe von der gespeicherten Abgrenzung abweicht, begonnene Belegauswahlen aus `evidencePickDrafts` mit Auswahl oder Text (benannt nach Kategorie, Position des Eintrags in der Kategorie, Anwendungsbereich und Titel oder Fundort; ein Entwurf von „Beleg neu zuordnen“ als „Neuzuordnung“ statt „Belegauswahl“), und nicht gespeicherte Importziele (`importTargets`) des Zielbereichs, beim Verbund-Restore nur die des Zielverbunds und seiner bisherigen und wiederhergestellten Dokumente, beim Gesamt-Restore alle, auch Importziele eines Dokuments, das weder Speicher noch Sicherung enthält (`collectRestoreInputs()`, `src/state/workspaceRestore.ts`). Eine Umbenennung wird gespeichert oder verworfen, ein begonnener Anwendungsbereich oder Verbund angelegt oder verworfen, ein Importziel verworfen oder im Dokument bearbeitet; ein Abgrenzungsentwurf gespeichert oder verworfen, eine Belegauswahl und ein Importziel ohne Dokument nur verworfen. Ein Abgrenzungsentwurf speichert mit dem Vergleichsstand aus `boundaryDraftBase()`; liegt inzwischen eine geänderte Abgrenzung vor, scheitert das Speichern als Konflikt. Die Vorschau erscheint erst, wenn keine solche Eingabe offen ist; nach einer Klärung liest das Prüfblatt sie neu. Liefert die Verbundvorschau den Scope-Zustand `conflict`, zeigt das Prüfblatt sofort die Konfliktansicht ohne Klärung; offene Eingaben bleiben unverändert. Ab dem Klick auf die Bestätigung sind alle Aktionen einschließlich „Vorher sichern“ gesperrt. Vor dem Schreiben prüft das Prüfblatt die Eingaben erneut, eine neue Eingabe verwirft die Vorschau. Die Bestätigung übergibt das unveränderte Vorschauobjekt. Nach Erfolg verwirft `discardReplacedInputs()` die Sitzungseingaben des ersetzten Bereichs, beim Gesamt-Restore alle, die Übersicht schließt die Umbenennen-Formulare der ersetzten Verbünde, und der Provider lädt Bestand, Verbundansicht und Analysen neu. `WORKSPACE_SAVE_CONFLICT` und `WORKSPACE_CONFIRMATION_REQUIRED` schreiben nichts; das Prüfblatt bietet eine neue Vorschau an. Ein Fehler beim Wiederherstellen lässt offene Eingaben und bereits gespeicherte Umbenennungen unverändert.
- Der Export ist die **einzige** Datenausleitung und wird stets vom Nutzer ausgelöst.

### Rettungsexport neuerer oder nicht migrierbarer Datenbanken

Bei `db.verno > STORAGE_SCHEMA_VERSION` oder nach `WORKSPACE_MIGRATION_FAILED` liest `src/adapters/workspaceRecoveryStorage.ts` die tatsächlichen `IDBDatabase.objectStoreNames` mit nativen Cursorn in einer einzigen schreibgeschützten Transaktion. Die Store- und Schlüsselsammlungen haben keinen Prototyp; auch `__proto__`, `constructor` und `toString` bleiben eigene Einträge. Die Serialisierung beginnt nach Abschluss der Lesetransaktion. Die aktuelle Datenbankversion verwendet `workspaceBackupStorage.ts` mit ihren Byte-, Knoten- und Strukturprüfungen.

`src/adapters/workspaceRecoveryJson.ts` prüft JSON-Bäume in einer Tiefensuche mit Iteratoren und einer WeakSet-Identitätsmenge vor der Serialisierung; diese Vorprüfung baut keine zweite kodierte Knotenliste auf. Ein JSON-Baum ohne besondere Werte behält das normale Gesamtformat. Enthält der Snapshot besondere Werte, gemeinsame Objektreferenzen, Zyklen oder Arraylücken oder erreicht ein Objekt die Tiefe 128, trägt das Bündel `format: "gspp-workspace"`, die höhere `storageSchemaVersion`, `valueEncoding: "gspp-structured-clone-v1"` und `payload: { root: 0, nodes: [...] }`. Die flache Graphkodierung verarbeitet auch tiefere Bäume iterativ. Der Wurzelknoten enthält das gesamte ursprüngliche Gesamtbündel einschließlich Stores und `outOfLineKeys`. Jede Referenz ist ein nullbasierter Index in `nodes`; Nutzerobjekte und Arrays haben eigene Knoten und können deshalb keine Typmarkierungen vortäuschen.

| Knoten | Bedeutung |
| --- | --- |
| `["value", wert]` | `null`, Zeichenkette, Boolean oder endliche Zahl außer negativer Null |
| `["number", text]`, `["bigint", text]`, `["undefined"]` | `-0`, `NaN`, `Infinity`, `-Infinity`, dezimales BigInt beziehungsweise `undefined` |
| `["object", [[name, referenz], ...]]` | Eigene aufzählbare Objektfelder |
| `["array", länge, [[name, referenz], ...]]` | Arraylänge und vorhandene eigene Einträge einschließlich zusätzlicher Eigenschaften; fehlende Indizes bleiben Lücken |
| `["date", text]` | Millisekunden seit Unix-Epoche als Dezimaltext; `"NaN"` erhält ein ungültiges Datum |
| `["buffer", base64]` | Sämtliche Bytes eines ArrayBuffer mit fester Größe |
| `["view", typ, pufferreferenz, byteOffset, byteLength]` | TypedArray oder DataView mit Typnamen, gemeinsamem Puffer und Ausschnitt in Bytes |
| `["map", [[schlüsselreferenz, wertreferenz], ...]]`, `["set", [referenz, ...]]` | Map- beziehungsweise Set-Einträge in Einfügereihenfolge |
| `["regexp", quelle, flags]` | Regulärer Ausdruck mit seinen IndexedDB-gespeicherten Eigenschaften |

Veränderbare ArrayBuffer und ihre TypedArray-/DataView-Ansichten sowie andere Werttypen, darunter Blob und File, brechen den Export mit `WORKSPACE_STORAGE_FAILED` ab; die Diagnose enthält keine Nutzdaten, und der gespeicherte Bestand bleibt unverändert. Ein Abbruch der nativen Lesetransaktion nach bereits gelesenen Zeilen liefert ebenfalls nur die redigierte Diagnose und kein Teilbackup; Zeilen und Schlüssel bleiben erhalten. Die geladene Anwendung lehnt die Wiederherstellung von Bündeln neuerer Speicherschemas einschließlich Graphbündeln vollständig ab. Die Graphkodierung erweitert weder die OSCAL-Importtypen noch die zugelassenen Werte des aktuellen Speicherschemas.

Die Heap-Messung des objektdichten Bündels bei 33 554 432 Bytes und 1 000 000 Knoten liefert unter Node v22.22.3 / V8 12.4.254.21-node.56 einen Median von 56 000 936 Bytes gehaltenem Ergebnisheap; die Spannweite der fünf Samples beträgt 1 781 424 Bytes.

## 12. Löschung

### Einzelnes Dokument

Eine Transaktion über: `documents`, `drafts`, `bindings` in **beiden** Richtungen, `reviewTrail`, `reviewBaseline`, sämtliche Indexeinträge dieser Stores, den In-Memory-View-Cache und den Klasse-2-Suchindex.

### Ein Informationsverbund

`deleteVerbund(verbundId)` entfernt den Verbund und seine Dokumente, Entwürfe, Bindungen beider Richtungen, Prüfspurzeilen und Vergleichsbasen in einer Transaktion. Dokumente anderer Verbünde bleiben erhalten.

### Vollständiger Arbeitsbereich

`deleteAll("delete-workspace", onFinal)` schließt die eigene Verbindung und ruft `deleteDatabase('gspp-workspace')` auf. `onFinal` erhält den nativen Ausgang (`onsuccess` oder `onerror`) desselben Requests genau einmal, auch nach einer Meldung `WORKSPACE_DELETE_PENDING`. Bei `onblocked` meldet der Adapter nach `WORKSPACE_DELETE_BLOCKED_TIMEOUT_MS` (2 000 ms) `WORKSPACE_DELETE_PENDING`. Der Code bedeutet: Die Löschung ist angefordert, der Bestand ist bis zum Schließen der blockierenden Verbindung weiter vorhanden, und der Browser schließt die Löschung danach ab. Der Browser kann einen gestarteten Löschrequest nicht abbrechen; die eigene Verbindung des Adapters ist bereits geschlossen, ein Export über diese Instanz ist danach nicht möglich. Der Browser reiht jedes weitere Öffnen hinter dem ausstehenden Löschrequest ein; `WorkspaceStore.open()` meldet dann nach `WORKSPACE_OPEN_TIMEOUT_MS` (2 000 ms) `WORKSPACE_OPEN_TIMEOUT`. Endet die Existenzprüfung des abgebrochenen Öffnens erst nach dieser Frist, legt der Adapter keine Datenbank an; kommt die Verbindung erst nach der Frist zustande, schließt er sie sofort wieder. Der Adapter hält weder Quellgraphen noch Views oder Suchindizes als Cache.

#### Bedienung und Sitzungskoordination

Die Übersicht `src/features/workspace/VerbundOverviewPage.tsx` schließt den Abschnitt „Alle Informationsverbünde“ mit dem Einstieg „Alle lokalen Daten löschen…“ ab; der Dialog `src/features/workspace/WorkspaceDeleteDialog.tsx` führt Sicherungsangebot, Bestätigung und die Zustände der Löschung. Öffnen und Abbrechen des Dialogs rufen keine Speicheroperation auf. „Vorher sichern“ wartet laufende Anlagen und Umbenennungen aus der Übersicht oder aus der Klärung des Dialogs ab, ruft danach `flushAutosaves()` auf, legt offene Umbenennungen von Verbünden und Anwendungsbereichen, eine begonnene Anlage eines Anwendungsbereichs, Importzuordnungen und einen Namen im Formular „Informationsverbund anlegen“ zum Speichern beziehungsweise Anlegen oder Verwerfen vor und exportiert danach die Gesamtsicherung; ein Fehler dabei sperrt die Löschbestätigung dieses Dialogs. Formular und Klärungszeile legen über denselben Weg an: Läuft die Anlage desselben Namens bereits über den anderen Einstieg, wartet der zweite deren Ergebnis ab und legt nur nach deren Fehlschlag selbst an. Nach einer Anlage leeren Formular und Klärung nur den angelegten Namen; ein während der Anlage getippter Name bleibt im Formular stehen und wird von „Vorher sichern“ zur Klärung vorgelegt. Ebenso schließt eine gespeicherte Zeilenumbenennung ihr Formular nur, wenn es noch den gespeicherten Namen enthält; ein während des Speicherns getippter Name bleibt offen und wird zur Klärung vorgelegt, auch der ursprüngliche Name. `pendingRestoreInputs()` vergleicht offene Umbenennungen mit den frisch aus dem Speicher gelesenen Namen der Verbünde und Anwendungsbereiche. Eine Klärungsaktion blendet die Klärungsliste aus, bis der Dialog die offenen Eingaben neu gelesen hat; je „Vorher sichern“ entsteht höchstens ein Download.

`src/state/workspaceSession.ts` koordiniert die Tabs über Web Locks. Jeder Tab hält ab dem Öffnen des Speichers einen Lock `gspp-workspace-session-<zufällige UUID>`. Anmeldung und Löschdialog laufen über den Lock `gspp-workspace-gate`: Die Anmeldung fordert ihn geteilt an, der Dialog exklusiv mit `ifAvailable` und liest unter ihm `locks.query()`. Ein besetzter Lock oder ein fremder Sitzungs-Lock sperrt Sicherung und Löschbestätigung („Andere Arbeitsbereich-Tabs schließen“). Die Meldung steht in einer vorab eingehängten Statusregion und beschreibt den Button „Erneut prüfen“ (`aria-describedby`); nach bestandener erneuter Prüfung liegt der Fokus auf der Überschrift „Vor dem Löschen sichern“, bei fortbestehender Sperre bleibt er auf „Erneut prüfen“. Ohne fremde Sitzung hält der Dialog den Lock bis zum Abbruch oder bis zum endgültigen Ausgang des Löschrequests; ein in dieser Zeit geöffneter Tab wartet mit dem Öffnen des Speichers. Danach öffnet dieser Tab nur einen vorhandenen Speicher (`WorkspaceStore.openExisting()`); ist die Datenbank gelöscht, setzt er `status: 'deleted'` und legt sie nicht an. Fehlt `navigator.locks` oder scheitert die Prüfung, bleibt die Löschbestätigung gesperrt (`WORKSPACE_SESSION_UNAVAILABLE`); „Sicherung exportieren“ im Kopf der Übersicht bleibt verfügbar. Ein Tab ohne dieses Protokoll oder eine fremde native Verbindung wird nicht erkannt und führt zu `WORKSPACE_DELETE_PENDING`.

`deleteWorkspace()` in `src/state/WorkspaceContext.tsx` startet je Bestätigung genau einen Löschrequest. Ab dem Start hält der Context keinen Port: Schreib-, Lese- und Öffnungspfade des Bereichs enden mit `WORKSPACE_STORAGE_FAILED`, ohne den Speicher zu erreichen, und Meldungen überholter Rückläufe entfallen. `WORKSPACE_DELETE_PENDING` setzt den Zustand `deletion: 'pending'`; der Dialog bietet dann keine Aktion. Der native Erfolg leert Bestand, geladene Ansicht, Importziele, Umbenennungs- und Zeilenentwürfe, das Namensfeld und die Wiederherstellungsmeldung der Übersicht, Speichermeldungen und Analysestand und setzt `status: 'deleted'`; die Übersicht meldet „Lokale Daten gelöscht“ über ihre vorab eingehängte Statusregion, zeigt die Meldung sichtbar und setzt den Fokus auf die Seitenüberschrift. Solange die Statusregion eine Meldung trägt, beschreibt sie die Seitenüberschrift (`aria-describedby`), sodass ein Screenreader sie mit dem Fokuswechsel vorliest. Der Context öffnet den Speicher danach nicht selbst; erst „Anlegen“, eine unter „Sicherung wiederherstellen…“ gewählte Datei oder ein erneutes Betreten des Bereichs legt eine neue Datenbank an. Der native Fehler setzt `deletion: 'failed'` und `status: 'unavailable'`; der Bestand bleibt im Zustand des Tabs unverändert, und „Neu laden“ öffnet den Speicher erneut. „Schließen“ im Fehlerdialog setzt den Fokus auf „Neu laden“ in der Speichermeldung, weil der Löscheinstieg dann gesperrt ist.

Bei `pagehide` mit `persisted` schließt der Provider die Verbindung und beendet die Sitzung; bei `pageshow` mit `persisted` lädt er die Seite neu. Der Sitzungs-Lock endet sonst mit dem Tab. Die Verbundansicht meldet während einer laufenden Löschung `failed` und nach dem Erfolg `not-found`.

### Vollständige Aufzählung der Löschziele

| Ziel | erfasst durch |
| --- | --- |
| `methodikScopes`, `verbuende`, `documents`, `drafts`, `bindings`, `reviewTrail`, `reviewBaseline`, `workspaceMeta` | Dokument-, Verbund- bzw. Gesamtlöschung |
| Indizes dieser Stores | mit dem jeweiligen Store |
| View-Cache im Arbeitsspeicher | ausdrücklich geleert |
| Klasse-2-Suchindex im Arbeitsspeicher | ausdrücklich geleert |
| App-interne Backups und temporäre Kopien | es gibt sie nicht; die Anwendung legt keine an |

**Die Anwendung führt keine app-internen Backups.** Ein Backup entsteht ausschließlich als vom Nutzer ausgelöste Datei außerhalb der Anwendung.

### Was die Löschung ausdrücklich nicht erfasst

- Bereits exportierte Dateien im Dateisystem des Nutzers
- Kopien im Papierkorb des Betriebssystems oder in dessen Backups
- Kopien, die der Nutzer selbst weitergegeben hat

Diese Grenze wird gegenüber dem Nutzer benannt.

## 13. Grenzen des Schutzes

**Local-first ist eine Aussage über den Verarbeitungsort, keine Schutzzusage.** Der Vertrag legt fest:

- Die Dokumente liegen **unverschlüsselt** im Browserprofil. Wer Zugriff auf das entsperrte Gerät oder das Profil hat, kann sie lesen — geteilte Arbeitsplätze sowie Vertretungs- und Administrationszugänge eingeschlossen.
- Bei Geräteverlust sind die Dokumente für Dritte lesbar, soweit diese Zugang zum Profil erhalten.
- Es existiert keine serverseitige Kopie. Bei Verlust von Gerät oder Browserprofil sind die Daten verloren; eine Wiederherstellung durch den Betreiber ist unmöglich.

Riskante Aktionen — Gesamtlöschung, Wiederherstellung aus einem Backup über Bestandsdaten, Verwerfen eines Entwurfs — verlangen eine ausdrückliche Bestätigung, die den nicht umkehrbaren Teil benennt.

### Keine Verschlüsselung

Der lokale Speicher wird **nicht** verschlüsselt. Es gibt keine Instanz für Hinterlegung oder Rücksetzung eines Schlüssels; die einzige Quelle wäre eine Nutzer-Passphrase, deren Verlust endgültigen, nicht wiederherstellbaren Datenverlust bedeutete. Gegen die schwerste Restgefahr — Ausführung fremden Codes im eigenen Origin — schützte die Verschlüsselung ohnehin nicht, weil der Klartext zur Laufzeit im Speicher liegt. An ihre Stelle treten die Grenzaussage (§14) und der Export als Schutz- und Wiederherstellungsmaßnahme (§11). Eine spätere Einführung verlangt einen eigenen ADR zur Recovery-Frage ohne Backend.

## 14. Vorgaben an die Datenschutzseite

Dieser Vertrag trifft **keine** datenschutzrechtlichen Aussagen. Die rechtliche Einordnung liegt in [GSPP-341](https://linear.app/grundschutz-plus-plus/issue/GSPP-341) und ist dort verantwortet. Mit der ersten Speicherfunktion bildet die Datenschutzseite ab:

1. Dass eigene Dokumente auf Wunsch im Browser gespeichert werden und das Gerät nicht verlassen.
2. Dass die Anwendung keine Löschfrist setzt und nichts automatisch löscht, der Browser lokal gespeicherte Daten aber ohne Rückfrage entfernen kann (§3).
3. Dass einzelne Dokumente und der gesamte Arbeitsbereich vollständig gelöscht werden können.
4. Dass die Ablage **unverschlüsselt** erfolgt und was daraus für geteilte Geräte und Geräteverlust folgt (§13).
5. Dass es keine Kopie beim Betreiber gibt und der Export deshalb die einzige Sicherung ist.
6. Dass Prüfspur und Vergleichsbasis lokal bleiben, eine Freigabe Rollen-, Partei- und Begründungsangaben in das exportierte Dokument schreibt und weder Signatur noch Identitätsprüfung stattfinden.

Die Projektbegriffe „Klasse 1", „Klasse 2" und „Arbeitsbereich" erscheinen im Seitentext nicht.

## 15. Testorakel

Die Browsertests `src/test/browser/workspace*.browser.test.ts` prüfen mit nativer IndexedDB unter dem Egress-Guard Schema, Transaktionen, Konflikte, Quota, Backup und Wiederherstellung beider Bündelformate, Löschung und Migration. Die Tests `src/adapters/workspace*.test.ts` prüfen die fail-closed Eingangsgrenzen der Bündel, den Backup-Worker und deterministische IndexedDB-Fehlerfälle mit `fake-indexeddb`. Jedes Orakel benennt, was verglichen wird und wann der Test fehlschlägt.

### Migrationsorakel

Verglichen wird ein gespeichertes Dokument vor und nach einer Speicher-Schema-Migration in: kanonischer Serialisierung von `source`, `source.<root>.metadata.oscal-version`, `source.<root>.uuid`, `source.<root>.metadata.last-modified` und `localId`. *Fehlschlag,* wenn eines dieser fünf Felder abweicht — oder wenn nach einem absichtlich fehlerhaften Datensatz ein teilmigrierter Zustand vorliegt statt des Vorzustands.

### Gesamt-Restoreorakel

`src/test/browser/workspaceRestorePreview.browser.test.ts` prüft lesende Vorschau, eingefrorene Datei- und Instanzbindung, Konkurrenzänderungen aller Storearten, Datenbankneuanlage, Versionswechsel, erfolgreiche Ersetzung einschließlich Prüfspur und Vergleichsbasis sowie Quota- und native Requestfehler nach begonnenem Ersatz. Der Vergleich des vollständigen Exports vor und nach einer Ablehnung schlägt bei jeder Teilmutation fehl. Die Stempelprüfungen vergleichen den frischen Live-Wert mit dem erhaltenen Dateiwert und den Exporten nach Umbenennung.

### Verbund-Restoreorakel

`src/test/verbundRestorePreviewContract.ts` führt denselben Verbundrestore-Vertrag in Adaptertests und Chromium mit nativer IndexedDB und Modul-Workern aus. Er prüft lesende Vorschau, Instanz-/Datei-/Restoreartbindung, erwartetes Fehlen, vollständige Zieldokumentmengen, unabhängige Trail-/Baseline-Sequenzen, unbeteiligte Änderungen, Datenbankwechsel, erneute Kollisionsprüfung und vollständigen Rollback bei Quota- und Requestfehlern.

### Löschorakel

Ein Fixture trägt eine eindeutige Sentinel-Zeichenkette in `source`, im persistierten Draft und in einem Bindungseintrag. Nach der Löschung wird gesucht in: allen Objekt-Stores per Cursor, allen Indexschlüsseln, dem View-Cache und dem Klasse-2-Suchindex. *Fehlschlag,* wenn die Zeichenkette noch auffindbar ist — oder wenn bei der Einzellöschung ein Kontrolldokument verschwunden ist.

### Round-trip-Orakel

Ein unverändertes Dokument wird importiert, gespeichert, geladen und exportiert. Verglichen wird die kanonische Serialisierung von Export und Ausgangsdokument sowie einzeln `uuid` und `metadata.last-modified`. *Fehlschlag,* wenn die Serialisierungen abweichen, wenn `uuid` oder `last-modified` sich geändert haben, oder wenn ein Envelope-Feld im Export auftaucht.

### Prüfspur-Orakel

Ein Prüfpunkt über einem gespeicherten Dokument lässt `uuid` und `metadata.last-modified` unverändert und schreibt keine Aktion. Eine Freigabe schreibt genau eine Aktion in `metadata.actions` und genau eine Trail-Zeile `approved`; nach einer Inhaltsänderung meldet der gespeicherte Stand `stale`. *Fehlschlag,* wenn ein Prüfpunkt das Dokument ändert, eine Freigabe ohne Trail-Zeile besteht oder ein überholter Stand weiter als freigegeben gilt.

### Negativkorpus

| Fall | Erwartetes Verhalten | Fehlschlag, wenn |
| --- | --- | --- |
| Abgebrochene Transaktion | vollständiger Vorzustand | ein Teilergebnis persistiert ist |
| Quota-Überschreitung | Schreibvorgang abgelehnt, benannte Diagnose | teilweise geschrieben oder still verworfen |
| Unbekannte neuere `storageSchemaVersion` | Schreibsperre, Lesen und Export möglich | geschrieben, migriert oder vollständig gesperrt |
| `href` auf nicht vorhandenes lokales Dokument | benannte fail-closed Diagnose | Rateverfahren, Netzwerkzugriff oder stiller Leerwert |

### Zusätzliche Invarianten

| Invariante | Fehlschlag, wenn |
| --- | --- |
| `localId ≠ source.<root>.uuid` | ein Speicherschlüssel gleich einer Dokument-UUID ist |
| Kein Klasse-1-Inhalt im Arbeitsbereich | ein Store einen Artefaktinhalt statt eines `artifactKey` trägt |
| Übernahme nur aus `supported` | ein Artefakt mit anderem Lifecycle referenziert oder übernommen werden kann |
| Kein Egress | über die Testlaufzeit ein ausgehender Request entsteht |

Die Egress-Prüfung läuft in der Browser-Lane und ist die Geltungsbedingung der datenschutzrechtlichen Einordnung.

## 16. Abgrenzung

Nicht Gegenstand dieses Vertrags:

- Backend, Synchronisation, geräteübergreifender Zugriff, Zusammenarbeit — nach [ADR-3](https://linear.app/grundschutz-plus-plus/issue/ADR-3) keine Produktziele
- Verschlüsselung des lokalen Speichers (§13); eine Einführung verlangt einen eigenen ADR
- Die Entscheidung, welche BSI-Artefakte `supported` werden (§8)
- Datenschutzrechtliche Aussagen — sie liegen in [GSPP-341](https://linear.app/grundschutz-plus-plus/issue/GSPP-341)
- Die Auswahl der IndexedDB-Abstraktion — entschieden in [GSPP-340](https://linear.app/grundschutz-plus-plus/issue/GSPP-340)

## Quellen

Metaschemas abgerufen und verifiziert am 2026-08-09, Tag `v1.2.2`.

- Metadaten-Metaschema (`revisions`, `version`, `oscal-version`, `last-modified`):
  [oscal_metadata_metaschema.xml @ v1.2.2](https://github.com/usnistgov/OSCAL/blob/v1.2.2/src/metaschema/oscal_metadata_metaschema.xml)
- Root-UUID-Deklarationen der acht Modelle:
  [src/metaschema @ v1.2.2](https://github.com/usnistgov/OSCAL/tree/v1.2.2/src/metaschema)
- Model Reference v1.2.2:
  [pages.nist.gov/OSCAL-Reference/models/v1.2.2](https://pages.nist.gov/OSCAL-Reference/models/v1.2.2/)
