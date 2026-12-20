# OSCAL-Versionsmatrix und Migrationspolitik

Dieses Dokument legt fest, welche Kombinationen aus OSCAL-Root-Typ und
deklarierter Modellversion der Navigator kennt, welches NIST-Schema für jede
Kombination gilt, woher dieses Schema stammt und wie ein Versionswechsel
abgearbeitet wird.

Es beschreibt **was gegen welches Schema** geprüft wird. **Womit und wo**
geprüft wird, steht im [Validierungsvertrag](OSCAL_VALIDATION.md).

## Verankerung und einzige Quelle der Wahrheit

Die Matrix lebt als Daten in
[`src/domain/oscalVersionMatrix.mjs`](../src/domain/oscalVersionMatrix.mjs),
**nicht** in `sourceRegistry.mjs`:

- Die Matrix führt alle **acht** OSCAL-Root-Modelle. Das Quellregister führt
  nur Produktartefakte; Zellen ohne Artefakt gehören nicht dorthin.
- Das Quellregister sagt, welche Produktartefakte es gibt und welche Version
  das konkrete BSI-Dokument deklariert. Begleitartefakte bringen ihre Version
  in `metadata.oscal-version` selbst mit. Die Matrix sagt, welche
  Root×Version-Paare der Standard kennt und welches Schema dafür gilt.

Jeder Fakt hat damit genau einen Ort:

| Fakt | Ort |
| --- | --- |
| Root-Typ × Version existiert im Standard | `oscalVersionMatrix.mjs` |
| Schema-Dateiname, Release-Tag, `$id`, SHA-256, Ablageort | `oscalVersionMatrix.mjs` |
| Erwartete `oscal-version` eines Produktartefakts | `sourceRegistry.mjs` |
| Lifecycle eines Produktartefakts (`supported`/`draft`) | `sourceRegistry.mjs` |
| `oscal-version` eines Begleitartefakts | das Dokument selbst (`metadata.oscal-version`) |
| Lifecycle eines Begleitartefakts (`preview`/`blocked-by-upstream`) | Prüfergebnis in `scripts/companion-artifacts.mjs` |

Der Lifecycle wird **nicht** in die Matrix dupliziert: er ist eine
Eigenschaft des Artefakts, nicht der Root×Version-Zelle. Für Produktartefakte
stellt `getSchemaPinForArtifact()` die Verbindung her; für Begleitartefakte
wählt `resolveSchemaBinding()` die Zelle aus der deklarierten Version.

`validateSourceRegistry()` kreuzt beide beim Import: eine fehlende, nicht
gepinnte oder für den Root-Typ unmögliche Version lässt das Modul sofort
scheitern.

## Die Matrix

Acht Root-Modelle über fünf gepinnte Versionen ergeben 40 Felder, von denen
**38 existieren**. `npm run verify-oscal-schemas` prüft die eingecheckten
Release-Assets gegen die Pins in `src/domain/oscalVersionMatrix.mjs`.

| Root-Key | 1.1.2 | 1.1.3 | 1.2.1 | 1.2.2 | 1.2.3 |
| --- | --- | --- | --- | --- | --- |
| `catalog` | ja | ja | ja | ja | ja |
| `profile` | ja | ja | ja | ja | ja |
| `mapping-collection` | **nein** | **nein** | ja | ja | ja |
| `component-definition` | ja | ja | ja | ja | ja |
| `system-security-plan` | ja | ja | ja | ja | ja |
| `assessment-plan` | ja | ja | ja | ja | ja |
| `assessment-results` | ja | ja | ja | ja | ja |
| `plan-of-action-and-milestones` | ja | ja | ja | ja | ja |

### Verbotene Zellen

`mapping-collection` wurde mit OSCAL 1.2.0 eingeführt. In den Releases v1.1.2
und v1.1.3 liefert `oscal_mapping_schema.json` HTTP 404. Ein
`mapping-collection`-Dokument mit einer Version unter 1.2.0 wird mit der
eigenen Diagnose (`OSCAL_ROOT_VERSION_IMPOSSIBLE`) abgelehnt — auch für
Versionen, die das Projekt gar nicht pinnt.

## Schema-Provenienz

Bezugsmuster:
`https://github.com/usnistgov/OSCAL/releases/download/v<VERSION>/<ASSET>`

Ablageort im Repository: `schemas/oscal/v<VERSION>/<ASSET>`

Alle 38 existierenden Zellen liegen als Datei dort — zusammen 3 791 469
Bytes. Die beiden unmöglichen `mapping-collection`-Zellen haben **keine**
Datei.

Die Artefakte stammen unverändert aus den offiziellen NIST-Releases und stehen
unter **CC0 1.0 / Public Domain** mit erbetener Quellennennung
([`LICENSE.md` @ v1.2.3](https://github.com/usnistgov/OSCAL/blob/v1.2.3/LICENSE.md)).

### Zwei Kommandos, zwei Aufgaben

| Kommando | Netz | Prüft | Läuft in CI |
| --- | --- | --- | --- |
| `npm run verify-oscal-schemas` | nein | die **eingecheckten** Bytes: SHA-256, `$id`, `$schema` = draft-07, und dass unter `schemas/oscal/` keine Datei ohne Pin liegt | ja |
| `npm run sync-oscal-schemas` | ja | einen **frischen Download** gegen dieselben Pins und legt ihn ab | nein |

Der Verify-Lauf (`scripts/verify-oscal-schemas.mjs`) nimmt kein `fetch` in die
Hand; das ist als Test festgehalten. Der Wartungslauf
(`scripts/sync-oscal-schemas.mjs`) bleibt der einzige Ort, an dem ein Schema
über das Netz bezogen werden darf, und läuft nur auf ausdrückliche Anforderung.

`.gitattributes` schließt für `schemas/oscal/**` die Zeilenenden-Normalisierung
aus (`-text`). Ein Clone mit `core.autocrlf=true` würde sonst die Bytes
verändern und die Hashprüfung auf genau dieser Maschine falsch-rot machen,
bei unverändertem Repository-Inhalt.

Die Bytes werden zur Laufzeit **nicht** erneut gehasht: Der Bundler
transformiert sie, und ein im selben Bundle mitgelieferter Sollwert würde sich
selbst bestätigen. Die Abgrenzung zur Laufzeitprüfung der
`public/data/`-Artefakte steht in [INTEGRITY.md](./INTEGRITY.md#überblick).

### Die `$id` ist nicht aus dem Dateinamen ableitbar

NIST verwendet bei drei der acht Root-Typen im Asset-Namen einen anderen
Bezeichner als in der `$id`. Die `$id` ist deshalb pro Root-Typ explizit
gepinnt.

| Asset-Name | `$id`-Bezeichner |
| --- | --- |
| `oscal_component_schema.json` | `oscal-component-definition-schema` |
| `oscal_assessment-plan_schema.json` | `oscal-ap-schema` |
| `oscal_assessment-results_schema.json` | `oscal-ar-schema` |

Die übrigen fünf Root-Typen verwenden denselben Bezeichner in beiden.

### Gepinnte Zellen

| Root-Key | Version | Asset | SHA-256 |
| --- | --- | --- | --- |
| `catalog` | 1.1.2 | `oscal_catalog_schema.json` | `5b069afa4f4ecc38d59914dab56098566d4247d3578a2123c030c80d36fc5104` |
| `catalog` | 1.1.3 | `oscal_catalog_schema.json` | `5e120afbd14c480a9498ab6388857ef32b3b880e458525e966ff7c7f59333d90` |
| `catalog` | 1.2.1 | `oscal_catalog_schema.json` | `c0ae626d6bafe318db68692152d0cbbebf29ba7226b1596a5513cc5d1754504d` |
| `catalog` | 1.2.2 | `oscal_catalog_schema.json` | `fdc559f5dff6848b1ebbe1898a69cc08263479f7c796e2f056412059e7489d0c` |
| `catalog` | 1.2.3 | `oscal_catalog_schema.json` | `ab95836e9e8dfeb6fde80007f6cc76fa3192f595d427c751a3f3923c3f474fc2` |
| `profile` | 1.1.2 | `oscal_profile_schema.json` | `c910ea1a852e9d4ccfb7f6a8d0898b0cd4f137e48f88886412a083c8d87d540a` |
| `profile` | 1.1.3 | `oscal_profile_schema.json` | `d14c99b4bc48cb1ef370cd27a78c23e04bab847e737e11f478b37714db30851b` |
| `profile` | 1.2.1 | `oscal_profile_schema.json` | `3b92e83ef9043af573ca81a451f899adf6855440b0974fb448b9c635fead7983` |
| `profile` | 1.2.2 | `oscal_profile_schema.json` | `04329bd68032f48825f712f79576b3fd00e129e59d3597beb56ed72c17277f66` |
| `profile` | 1.2.3 | `oscal_profile_schema.json` | `7c5ff5a92683b6a80ce6a3474dea04e0ea8680a4ecb60702ffa08ebfc677e6cb` |
| `mapping-collection` | 1.1.2 | — | **existiert nicht** |
| `mapping-collection` | 1.1.3 | — | **existiert nicht** |
| `mapping-collection` | 1.2.1 | `oscal_mapping_schema.json` | `5b8f6f9b8117bb42ad8466d11d1695f0be9cc31350c2a3aea770614d96d70d3f` |
| `mapping-collection` | 1.2.2 | `oscal_mapping_schema.json` | `45b4f909f72e17fbe8476e2a7f3d9f64ec42dc26ab2fe2d56c6b44fc57346022` |
| `mapping-collection` | 1.2.3 | `oscal_mapping_schema.json` | `ed28b68c8e56cc7d39f0c6076a5d7da3e8100fbe25abf5bb731120bd34f8817e` |
| `component-definition` | 1.1.2 | `oscal_component_schema.json` | `7b74710940ad39b6b63d4ddccbadf2c7d2e9bf11b07808d41d2aa27a4616e5ce` |
| `component-definition` | 1.1.3 | `oscal_component_schema.json` | `9bde069f8f65ec82ea626348cc40ae5d42b0f74c1a2a8b9289a1604bf521a15c` |
| `component-definition` | 1.2.1 | `oscal_component_schema.json` | `ce95b3b3ea8de87c020ad4a91075241f6f863a77afe212ee828009830d6042d1` |
| `component-definition` | 1.2.2 | `oscal_component_schema.json` | `3b6e0765c44037c4d1bfb2cdb972713917d3eca73e566c0e6c6881a565638830` |
| `component-definition` | 1.2.3 | `oscal_component_schema.json` | `95e76881151ececd5cb1a93ff0f70ad74b8cc1aa58771626ac8b262bf2c8e001` |
| `system-security-plan` | 1.1.2 | `oscal_ssp_schema.json` | `08d3faeb12f0fab7705dec15fb648c72400c7ab6ac0056222d49d21507e02a69` |
| `system-security-plan` | 1.1.3 | `oscal_ssp_schema.json` | `da5f452b9e7bdf85246b79ed32475cd419321eb600e6928439ae67aef5a63e53` |
| `system-security-plan` | 1.2.1 | `oscal_ssp_schema.json` | `3027ffb23ba94a8ca4e43ce9417cf2b02f27b7c36d8a4ead8fe2905483c6d10a` |
| `system-security-plan` | 1.2.2 | `oscal_ssp_schema.json` | `d7f9bf67101829083472a8f058a5b5ef078e09b3f699ac0c4dbe33a5b0671b6a` |
| `system-security-plan` | 1.2.3 | `oscal_ssp_schema.json` | `99b1bee2df5604a7d4f1faeab43148e0bd4c4a1f513cd0d2d0c7896aa216a1e7` |
| `assessment-plan` | 1.1.2 | `oscal_assessment-plan_schema.json` | `43464ad048b711c735934b66015bcf8239782c6263d377a742c6b205ea796ecb` |
| `assessment-plan` | 1.1.3 | `oscal_assessment-plan_schema.json` | `0850be91252390dde740a98fd2f0fc504cd0ba66fe8940c2b6242b7aa2fb36eb` |
| `assessment-plan` | 1.2.1 | `oscal_assessment-plan_schema.json` | `0153e4e0414903c51c13732d4158d955630e33a3ef009d2691cf3e07336136f4` |
| `assessment-plan` | 1.2.2 | `oscal_assessment-plan_schema.json` | `ba265f05982969142cbc3c6ed6bb99e0880081ceb366c152e44fe7e2b08aa125` |
| `assessment-plan` | 1.2.3 | `oscal_assessment-plan_schema.json` | `ea687b9d0ab1d84c9cb11ee0a5e22b17956fe892ee93f5acca937bef81d23ea2` |
| `assessment-results` | 1.1.2 | `oscal_assessment-results_schema.json` | `d033da70154cf6625ae46a746199e88e58f2928b1387dfac051d381b92f41b0d` |
| `assessment-results` | 1.1.3 | `oscal_assessment-results_schema.json` | `d9e34757f0c12aff61f52b821f0b8f83ba0ba75b3a149a202b08ba82f82bc4c3` |
| `assessment-results` | 1.2.1 | `oscal_assessment-results_schema.json` | `4f9e277a177adbcca9527612ce450a33dc6096773fa229d413d801d196c61985` |
| `assessment-results` | 1.2.2 | `oscal_assessment-results_schema.json` | `d4e1e7e17c6662814882810ad64075266964ee1a575759ce3955302fd74edcd9` |
| `assessment-results` | 1.2.3 | `oscal_assessment-results_schema.json` | `4034e2032332dbf597e59e0646ec16c2c31df992962490371e91f47b219ff42c` |
| `plan-of-action-and-milestones` | 1.1.2 | `oscal_poam_schema.json` | `906725163d767036c6189aec51252109b203214e121fc1acaff494b4d2dfbc04` |
| `plan-of-action-and-milestones` | 1.1.3 | `oscal_poam_schema.json` | `e404043fef9cc6108c0e895932f513043d54f28457b4eb02e74dc0cff1215e16` |
| `plan-of-action-and-milestones` | 1.2.1 | `oscal_poam_schema.json` | `c02062bbc6f5092012286cbc6161b643eb6aecfbb918cb5790be777860da2c11` |
| `plan-of-action-and-milestones` | 1.2.2 | `oscal_poam_schema.json` | `c8f2ce52b3c71299bb0c9e1cd950d48dc79d9f52920c543ac30b3c3f08c2e152` |
| `plan-of-action-and-milestones` | 1.2.3 | `oscal_poam_schema.json` | `f4fd94487408a9589954b5b92d88965c984d4f79b85365cc574b860898759437` |

Die Releases 1.2.1 und 1.2.2 erzeugen für jeden Root-Typ byte-gleich große
Dateien mit unterschiedlichem Inhalt; bei `catalog` und `mapping-collection`
hat auch 1.2.3 dieselbe Größe. Größe allein unterscheidet die Zellen also
nicht; nur der Hash trennt sie.

## Bauzeitgarantie: kein Schemabezug von einer fremden Origin

Kein Schema wird zur Laufzeit von einem fremden Host bezogen. Die Bytes stammen
aus den eingecheckten, gehashten Dateien unter `schemas/oscal/`;
`github.com` und `csrc.nist.gov` werden zur Laufzeit nie angefragt.

Das bedeutet **nicht** „kein Netzverkehr“: Der Worker lädt den Chunk der
ausgewählten Zelle zur Laufzeit als Modul **derselben Origin** nach, damit
nicht alle 38 Schemas in einer Datei liegen. Wo diese Grenze im Code und im
Browserorakel verläuft, steht in
[OSCAL_VALIDATION.md](./OSCAL_VALIDATION.md#schemazugriff-ein-lazy-chunk-derselben-origin-kein-externer-bezug).

Die Garantie ruht auf drei Stützen:

1. Genau ein Ort darf ein Schema beziehen:
   [`scripts/sync-oscal-schemas.mjs`](../scripts/sync-oscal-schemas.mjs). Er
   ist nicht Teil von `npm run build`, `npm run dev` oder `npm run
   fetch-catalog` und läuft nur auf ausdrückliche Anforderung.
2. Der Startpunkt muss eine HTTPS-URL auf
   `github.com/usnistgov/OSCAL/releases/download/` ohne Query sein; ein Pin
   mit fremdem Host wird vor dem ersten Netzaufruf abgewiesen.
3. Die Matrix selbst enthält keinen Ladepfad — `resolveSchemaBinding()` liefert
   nur Metadaten und greift nie auf das Netz zu.

### Redirects werden Hop für Hop validiert

GitHub liefert Release-Assets nicht selbst aus, sondern antwortet mit `302`
auf einen eigenen Asset-Host mit signierter Query:

```
github.com  →302→  release-assets.githubusercontent.com  →200
```

Der Wartungslauf folgt deshalb **nicht** automatisch (`redirect: 'manual'`),
sondern prüft jeden Sprung einzeln gegen eine Allowlist. Erlaubt sind nur die
strenge NIST-Release-Form und die GitHub-Asset-Hosts
`release-assets.githubusercontent.com` und `objects.githubusercontent.com`;
letztere dürfen die signierte Query tragen, aber keine Credentials. Die Kette
ist auf fünf Sprünge begrenzt.

Die Hash- und `$id`-Prüfung schützt den **Inhalt**, nicht die **Netzgrenze**:
Ein Redirect von der freigegebenen Release-URL auf einen fremden Host bliebe
sonst unbemerkt, solange die gelieferten Bytes ihre Pins treffen. Wechselt
GitHub den Asset-Host, scheitert der Wartungslauf fail-closed und benennt den
unerwarteten Host, statt ihm still zu folgen.

## Verhalten bei Versionsabweichung

Fail-closed. Es wird niemals gegen eine benachbarte Version validiert, und ein
Dokument wird nie „bestmöglich" interpretiert.

| Fall | Diagnosecode |
| --- | --- |
| Root-Key ist keiner der acht | `OSCAL_ROOT_TYPE_UNKNOWN` |
| `metadata.oscal-version` fehlt oder ist leer | `OSCAL_VERSION_MISSING` |
| Version ist nach Entfernen eines führenden kleinen `v` kein `x.y.z` | `OSCAL_VERSION_MALFORMED` |
| Modell existierte in dieser Version noch nicht | `OSCAL_ROOT_VERSION_IMPOSSIBLE` |
| Version ist gültig, aber nicht gepinnt | `OSCAL_ROOT_VERSION_UNSUPPORTED` |
| `$schema` widerspricht der deklarierten Version | `OSCAL_SCHEMA_DIRECTIVE_CONFLICT` |
| Schemadatei trifft ihren Hash nicht | `OSCAL_SCHEMA_HASH_MISMATCH` |
| Schemadatei trifft ihre `$id` nicht | `OSCAL_SCHEMA_ID_MISMATCH` |

Die Prüfreihenfolge ist festgelegt: Root-Typ, dann Versionsform, dann
Modellexistenz, erst dann der Pin. Ein `mapping-collection` mit Version 1.0.4
erhält deshalb „Modell existierte noch nicht" statt „Version nicht gepinnt".

Diagnosen nennen Artefaktschlüssel, Root-Typ, erwartete und gefundene Version
— niemals Dokumentinhalte.

### Führendes `v` in `metadata.oscal-version`

NIST selbst deklariert in [`usnistgov/oscal-content` am Tag
`v1.5.0`](https://github.com/usnistgov/oscal-content/tree/v1.5.0/nist.gov)
vier Kataloge mit `"oscal-version": "v1.2.2"` (CSF v2.0, SP 800-171 Rev. 3, SP
800-172 Rev. 3, SP 800-218 Version 1). Das gepinnte Schema lässt das zu:
`oscal-version` ist `StringDatatype`, dessen Muster nur Rand-Leerzeichen
ausschließt, aber kein Versionsformat festlegt.

Für Klasse-2-Dokumente entfernt `resolveSchemaBinding()` deshalb vor der
Formprüfung genau ein führendes kleines `v` (`normalizeDeclaredOscalVersion()`).
Die Normalisierung ist eine ausdrückliche Freigabe (`acceptVersionPrefix: true`),
die der Root-Dispatch nur für die Vertrauensklasse `class-2-local-user` erteilt
(`acceptsOscalVersionPrefix()`); ohne sie bindet die Matrix exakt. Mit Freigabe
bindet `v1.2.2` exakt dieselbe Zelle wie `1.2.2`; darüber hinaus wird nichts
umgeschrieben:

| Deklariert | Ergebnis |
| --- | --- |
| `v1.2.2` | Zelle `1.2.2` |
| `V1.2.2`, `vv1.2.2`, `v1.2` | `OSCAL_VERSION_MALFORMED` |
| `v1.2.4` | `OSCAL_ROOT_VERSION_UNSUPPORTED` — keine Nachbarversion |
| `v1.2.2` mit `$schema` einer anderen Zelle | `OSCAL_SCHEMA_DIRECTIVE_CONFLICT` |

Die Normalisierung dient ausschließlich der Matrixbindung. Das Quelldokument
und sein Metadatenwert bleiben unverändert — Schema-Validierung, Integrität,
Export und Anzeige sehen `v1.2.2`. Diagnose- und Referenzkontext der
Modelladapter tragen die gebundene Version nach derselben Klassenregel, für
Klasse 2 also `1.2.2`; ein Wert außerhalb der gepinnten Menge wird dort zu
`null`. Sie lesen sie über `readPinnedOscalVersion()` aus dem Root-Dispatch,
der dafür dieselbe Leselogik wie für die Bindung nutzt und
`toPinnedOscalVersion()` aufruft.

Klasse 1 ist davon ausgenommen, in `scripts/fetch-catalog.mjs` ebenso wie im
Browser: Ein BSI-Artefakt muss seine Version exakt so deklarieren, wie Matrix
und Quellregister sie führen, sonst bleibt `v1.2.2` `OSCAL_VERSION_MALFORMED`.
Das gilt auch für `class-1-unverified-public`, weil ein abweichender Hash die
Nutzung des Katalogs nicht verhindert. Wechselt ein BSI-Artefakt auf die
Präfixform, scheitern Fetch und Laden gleichermaßen, und die Änderung wird
nicht still übernommen.

### `metadata.version` ist kein Versionsindikator

`metadata.version` ist die Dokumentversion des Autors, `metadata.oscal-version`
die Modellversion. Nur letztere steuert die Schemaauswahl. Im Bestand trägt
`metadata.version` Zeitstempel (`2026-09-10T07:17:45.558103+00:00` in
`public/data/catalog.json`) — keiner davon ist eine OSCAL-Version.

### `$schema` ist zulässig, aber nie Autorität

NIST deklariert `$schema` in jedem Root-Schema als erlaubte, optionale und
wertfreie Property. Allein `metadata.oscal-version` wählt aus; ein
widersprüchliches `$schema` führt zur Ablehnung. Details im
[Validierungsvertrag](OSCAL_VALIDATION.md#die-schema-direktive-schema).

## Migrationspolitik

### Fall A — NIST veröffentlicht ein neues Release

Ein neues NIST-Release erweitert die Matrix **nicht** automatisch. Eine neue
Version wird nur aufgenommen, wenn ein registriertes Artefakt sie tatsächlich
deklariert oder eine Produktentscheidung sie verlangt.

Zwingende Schritte, alle in **einem** Änderungssatz:

1. Für jeden der acht Root-Typen prüfen, ob das Release-Asset existiert. Ein
   404 ist eine verbotene Zelle und wird als solche modelliert.
2. `PINNED_OSCAL_VERSIONS` erweitern und für jede existierende Zelle
   Dateiname, `$id`-Bezeichner, SHA-256 und Größe eintragen.
3. Die `$id` jedes neuen Assets gegen den erwarteten Bezeichner prüfen.
4. `npm run verify-oscal-schemas` läuft grün.
5. Positiv- und Negativorakel ergänzen; die Coverage-Invariante in
   `validateVersionMatrix()` erzwingt Vollständigkeit.
6. Diese Datei und die Tabelle im Validierungsvertrag aktualisieren.

Eine ältere Version wird erst entfernt, wenn kein registriertes Artefakt sie
mehr deklariert.

### Fall B — ein BSI-Artefakt wechselt seine Version

Bei einem Begleitartefakt übernimmt der Sync den Versionswechsel ohne
Codeänderung: Bindet die neue Version eine gepinnte Matrixzelle, lässt
`resolveCompanionOscalVersions()` sie für den Snapshot zu und erfüllt das
Dokument deren Schema, bleibt es `preview`, sonst wird es
`blocked-by-upstream`.

Bei einem Produktartefakt wird ein Versionswechsel im Sync-Lauf **automatisch
bemerkt**: sowohl `scripts/fetch-catalog.mjs` als auch
`scripts/catalog-sync-guard.mjs` vergleichen die gelesene
`metadata.oscal-version` gegen die Registry-Erwartung und brechen bei
Abweichung ab.

Zwingende Schritte für ein Produktartefakt:

1. Die neue deklarierte Version am gepinnten Snapshot auslesen und dabei
   Git-Blob-SHA und SHA-256 gegen `upstream-manifest.json` verifizieren.
2. Prüfen, ob die Zielversion gepinnt ist. Falls nicht, zuerst Fall A
   abarbeiten — niemals gegen eine Nachbarversion ausweichen.
3. Prüfen, ob die Kombination aus Root-Typ und neuer Version möglich ist.
4. Den noch gepinnten bisherigen Snapshot absichern, bevor sich
   `SOURCE_REGISTRY` ändert: seine SHA einer Registervariante in
   `sourceRegistry.mjs` zuordnen, die seine bisherige Versionserwartung trägt.
   `resolveSourceRegistry(snapshotSha)` liefert für jede in
   `LEGACY_SNAPSHOT_SHAS` geführte SHA das Legacy-Register und für jede andere
   SHA das aktuelle `SOURCE_REGISTRY`. Das Legacy-Register trägt genau einen
   Stand; ein Snapshot mit anderen Erwartungen braucht eine eigene Variante.
5. `oscalVersion` des Eintrags in `SOURCE_REGISTRY` aktualisieren, den
   Erwartungswert im Kompatibilitätstest mitziehen und die Versionsprüfung am
   neuen Snapshot und an jedem weiter unterstützten ausführen.
6. Bei einem `supported`-Artefakt zusätzlich den vollständigen Fetch-Lauf und
   die Integritätskette prüfen.

Eine Konvertierung zwischen OSCAL-Versionen findet nicht statt. Der Navigator
liest jedes Dokument gegen die Version, die es selbst deklariert.

## Kompatibilitätstest

`src/domain/sourceRegistry.test.ts` prüft alle registrierten
Produktartefakte gegen die Matrix: vollständige Abdeckung, exakte
Versionsübereinstimmung mit einem unabhängig ausgeschriebenen Orakel und ein
auflösbarer Schema-Pin pro Artefakt. Das Orakel ist ausgeschrieben, nicht aus
der Registry abgeleitet — eine stille Registry-Änderung fällt damit auf.

## Quellen

`src/domain/oscalVersionMatrix.mjs` bindet jede Schema-Datei an Version, SHA-256 und Bytezahl. `npm run verify-oscal-schemas` prüft die Dateien unter `schemas/oscal/` offline.

- [NIST OSCAL Releases](https://github.com/usnistgov/OSCAL/releases)
- [OSCAL 1.2.3](https://github.com/usnistgov/OSCAL/releases/tag/v1.2.3) ·
  [1.2.2](https://github.com/usnistgov/OSCAL/releases/tag/v1.2.2) ·
  [1.2.1](https://github.com/usnistgov/OSCAL/releases/tag/v1.2.1) ·
  [1.1.3](https://github.com/usnistgov/OSCAL/releases/tag/v1.1.3) ·
  [1.1.2](https://github.com/usnistgov/OSCAL/releases/tag/v1.1.2)
- [Versionierte Model Reference](https://pages.nist.gov/OSCAL-Reference/models/v1.2.2/)
- [OSCAL-Validierungsbegriffe](https://pages.nist.gov/OSCAL/learn/concepts/validation/)
- [Beispielkorpus oscal-content](https://github.com/usnistgov/oscal-content)
