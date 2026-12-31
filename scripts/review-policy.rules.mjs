/**
 * Regeltabelle der repo-internen Review-Policy (GSPP-374).
 *
 * Diese Datei enthält **nur Daten**: Regel-ID, Scope und Regeltext. Sie ist die
 * einzige Stelle, an der ein Regeltext geschrieben wird. Generator, Drift-Guard
 * und CLI liegen in `scripts/review-policy.mjs` und lesen von hier.
 *
 * Die Trennung hat einen messbaren Grund. SonarQubes Copy-Paste-Erkennung
 * normalisiert Literale; strukturgleiche Tabelleneinträge werden dadurch
 * zwangsläufig als Duplikat gemeldet, ohne dass Verhalten kopiert wäre. Weil
 * `sonar.cpd.exclusions` nur dateiweit greift, hätte eine Ausnahme auf einer
 * gemischten Datei auch die Logik von der Duplikatsprüfung befreit. Getrennt
 * deckt die Ausnahme in `sonar-project.properties` genau die Tabelle ab, und die
 * Logik bleibt vollständig geprüft.
 *
 * Regeltexte werden hier **ohne** den `<key>: `-Präfix geführt. Der Präfix ist
 * eine Krücke des Greptile-Importpfads (GSPP-354, fehlende Update-API) und
 * gehört dorthin, nicht in die Autorenquelle.
 */

/** @typedef {{ key: string, scopes: string[], body: string }} ReviewRule */
/** @typedef {{ path: string, description: string, scopes: string[] }} FileContext */

/** Risikohinweise, Anti-Slop und Warncheck für den CodeRabbit-Adapter. */
export const codeRabbitPolicy = {
  highRiskPaths: [
    'docs/REVIEW_INVARIANTS.md',
    '**/.gitar/**',
    '**/.greptile/**',
    '**/.cursor/**',
    '**/.coderabbit/**',
    '.github/skills/**',
    '**/.cursorrules',
    '**/greptile.json',
    '**/.coderabbit.yaml',
    '**/.coderabbit.yml',
    '**/.coderabbit.config.ts',
    'src/state/CatalogContext.tsx',
    'upstream-manifest.json',
    'schemas/**',
    '.github/workflows/**',
    '.github/actions/**',
    '.github/zizmor.yml',
    'sonar-project.properties',
    'scripts/vitest.corpus.config.ts',
    'vitest.browser.config.ts',
    'vite.config.ts',
    'package.json',
    'index.html',
    'src/test/browser/egressOracleContract.mjs',
  ],
  highRiskFileGroups: [
    {
      directory: 'scripts',
      extension: '.mjs',
      basenames: [
        'backmerge-main-to-develop',
        'catalog-sync-guard',
        'catalog-sync-policy',
        'check-deploy-idempotency',
        'cherry-pick-prepare',
        'cherry-pick-verify',
        'ci-scope',
        'companion-artifacts',
        'contentHashes',
        'control-identity-delta',
        'deployChecksums',
        'deployRunDisplay',
        'fetch-catalog',
        'git-changed-files',
        'githubApiFetch',
        'greptile-review-nudge',
        'oscal-domain-bridge',
        'oscal-schema-vendor',
        'pr-documentation-contract',
        'regularFileRead',
        'release-prepare',
        'review-policy',
        'review-policy.rules',
        'security-guards',
        'sonar-token-guard',
        'sync-oscal-schemas',
        'sync-upstream-manifest',
        'taxonomy-coverage',
        'transientRetry',
        'upstream-artifacts',
        'upstream-corpus-cache',
        'verify-browser-egress',
        'verify-catalog-deploy',
        'verify-coverage-report',
        'verify-documented-versions',
        'verify-node-version',
        'verify-oscal-schemas',
        'verify-upstream-oscal',
        'visual-regression',
        'vocabulary-utils',
        'workflowDefinitions',
      ],
    },
    {
      directory: 'src/adapters',
      extension: '.ts',
      basenames: [
        'oscalAdapter',
        'oscalAssessmentPlanAdapter',
        'oscalAssessmentPlanReaders',
        'oscalAssessmentPlanSelections',
        'oscalAssessmentPlanTasks',
        'oscalAssessmentResultsAdapter',
        'oscalAssessmentResultsFindings',
        'oscalAssessmentResultsReaders',
        'oscalComponentAdapter',
        'oscalComponentReaders',
        'oscalMappingAdapter',
        'oscalMappingReaders',
        'oscalPoamAdapter',
        'oscalPoamReaders',
        'oscalProfileAdapter',
        'oscalProfileReaders',
        'oscalReaders',
        'oscalRootAdapters',
        'oscalRootDocumentParse',
        'oscalSspAdapter',
        'oscalSspControl',
        'oscalSspReaders',
        'oscalSspSystem',
      ],
    },
    {
      directory: 'src/domain',
      extension: '.mjs',
      basenames: [
        'catalogLineage',
        'codeUnitOrder',
        'oscalVersionMatrix',
        'repositoryPath',
        'sha1',
        'sourceRegistry',
        'vocabularyRouteId',
      ],
    },
    {
      directory: 'src/domain',
      extension: '.ts',
      basenames: [
        'assessmentPlanModel',
        'assessmentResultsModel',
        'componentDefinitionModel',
        'controlRef',
        'evidenceObservationReferences',
        'evidenceReadModel',
        'integrity',
        'jsonGuards',
        'mappingModel',
        'oscalDiagnostics',
        'oscalDocumentContext',
        'oscalRootDispatch',
        'oscalRootDocument',
        'oscalVersionMatrix',
        'poamModel',
        'profileModel',
        'referenceGraph',
        'referenceGraphContext',
        'referenceGraphEdges',
        'referenceGraphIndex',
        'referenceGraphModel',
        'referenceGraphPolicy',
        'referenceResolution',
        'sourceRegistry',
        'systemSecurityPlanModel',
        'vocabularyNamespaces',
      ],
    },
    {
      directory: 'src/test/browser',
      extension: '.ts',
      basenames: [
        'browserEgressDecision',
        'browserEgressGuard',
        'browserFontSize',
        'browserReducedMotion',
        'browserSafeArea',
        'browserTouchInput',
      ],
    },
  ],
  mergeRiskGuidance: 'Reine Dokumentationsänderungen unter docs/** oder in README.md weisen auf niedriges Risiko hin. Die Einstufung für Pfade aus der Hochrisikoliste und für Änderungen an den beschriebenen Prüfverträgen in docs/ARCHITECTURE.md hat Vorrang.',
  // Nur Warnung: kein `label`. Eigene PR-Autoren sind ausdrücklich eingeschlossen.
  slopDetection: { enabled: true, include_all_authors: true },
  acceptanceCriteriaCheck: {
    name: 'Akzeptanzkriterien im PR-Body',
    mode: 'warning',
    instructions: 'Prüfe im Autorenbereich der PR-Beschreibung den Abschnitt mit der Markdown-Überschrift `## Akzeptanzkriterien` bis zur nächsten Überschrift der Ebene 1 oder 2 oder bis zum Ende der Beschreibung. Bestehe den Check genau dann, wenn dort mindestens ein Markdown-Listeneintrag mit sichtbarem Text steht. Zulässig sind Aufzählungen, nummerierte Listen und Aufgabenlisten. Ignoriere HTML-Kommentare, leere Listeneinträge und bloße Aufgabenmarker wie `[ ]` oder `[x]`. Melde bei fehlendem Abschnitt oder fehlendem Eintrag eine Warnung.',
  },
};

/** Rahmenregeln ohne Datei-Scope — gelten für jeden Review. @type {ReviewRule[]} */
export const globalRules = [
  {
    key: 'G1-sprache',
    scopes: [],
    body:
      `Verfasse Zusammenfassung und alle Reviewkommentare auf Deutsch. Fachbegriffe und Code-Bezeichner bleiben englisch.`,
  },
  {
    key: 'G2-anwendungskontext',
    scopes: [],
    body:
      `Die Anwendung läuft vollständig clientseitig auf GitHub Pages unter https://gspp-navigator.furater.com/ am Domain-Root. Öffentliche BSI-Artefakte kommen aus dem Quellregister über den gepinnten Build- und Integritätspfad; public/data/ ist gitignored. Die lokale Arbeitsbereichsinfrastruktur speichert organisationseigene OSCAL-Dokumente und Entwürfe in IndexedDB (gspp-workspace). Diese Inhalte können personenbezogene Daten, Systemdetails, Risiken und Nachweise enthalten und sind unvertraut. Es gibt kein Backend, keine Serverlaufzeit und keine Nutzerkonten. Melde keine Befunde, die einen nicht vorhandenen Server oder eine serverseitige Session voraussetzen; die lokale Datenbank und sensible Nutzerdaten sind ausdrücklich Reviewgegenstand. Klasse-1-Provenienz beruht auf Upstream-Pin, Allowlist, SHA-256 und SLSA-Attestation; diese Aussage gilt nicht für eigene Dokumente. Bewerte bei Ausbauregeln den konkret berührten Datenpfad: Das Fehlen einer optionalen oder noch nicht implementierten Produktfunktion ist für sich kein Befund.`,
  },
  {
    key: 'G3-nicht-melden',
    scopes: [],
    body:
      `Melde keine Einzelbefunde doppelt, wenn ein benannter CI-Check denselben Fall am geprüften Head zwingend abfängt. Melde konkrete Umgehung, Abschwächung oder fehlende Abdeckung des Checks. Lint, Typprüfung, Coverage, Actions-Pinning und die formale Dokumentationsauswahl gehören in CI. Gleichwertige Logik und Stilpräferenzen sind zulässig. Priorisiere verletzte Invarianten und überprüfbare Folgen.`,
  },
  {
    key: 'G4-befundqualitaet',
    scopes: [],
    body:
      `Ein Befund braucht einen konkreten Fehlerfall. Befunde nennen Regel-ID, geprüften Head, Auslöser, konkreten Eingabe- und Ausgangszustand, beobachtete oder aus Code nachvollziehbare Ausgabe sowie die verletzte Zusage. Prüfe Änderungen am Verhalten oder an Zusicherungen in UI, Hilfe, Doku oder Bericht. Verfolge die Wirkung auch aus einem gemeinsam genutzten Reader, Statusrechner, Referenzgraphen, Quellpin, Writer, Restore, Export oder Test-/CI-Guard bis zum betroffenen Verbraucher. Scopes liefern Kontext für diese Prüfung. Wende im Cross-Review betroffene Regeln auch bei indirekter Wirkung außerhalb eines Scopes an. Eine geplante Fähigkeit löst allein keinen PR-Befund aus. Beim ersten PR, der eine Teilfähigkeit einführt oder zusichert, gelten ihre fachlichen Bedingungen für diese Teilfähigkeit und jede damit behauptete Gesamtaussage. Bei Policy- und Gate-Änderungen prüft ein unabhängiger Reviewer Basis und Head auf gelöschte Regelwirkung, Scope-Verlust, umgangene Tests und Auslieferung. Fehlender Zugriff ist eine belegte Prüflücke. Trenne ihn vom reproduzierbaren Fehler.`,
  },
  {
    key: 'G5-priorisierung',
    scopes: [],
    body:
      `Priorisiere Befunde in dieser Reihenfolge:
1. Datenabfluss, gebrochene Verbundgrenzen, aktive Fremdinhalte und falsche Vertrauensaussagen sowie Brüche von Integritätsprüfung, Quellregister, Versionsmatrix oder Upstream-Allowlist.
2. Irreversibler Datenverlust: verlorene Quellfelder, überschriebene Bearbeitung, Teiltransaktionen und nicht wiederherstellbare Sicherungen.
3. Fachlich falsche Status-, Prüf-, Risiko- oder Aggregationsaussagen.
4. Undefinierte Fehlerpfade bei Netzwerk, Parsing, Worker, Speicherung und Export.
5. Dokumentation, die dem Code widerspricht.

Die Einstufung benennt jeweils den konkreten auslösenden Zustand und seine Auswirkung.`,
  },
  {
    key: 'G6-pruefgrenzen',
    scopes: [],
    body:
      `Bezeichne den geprüften SHA und die zugänglichen Belege. Prüfe Rulesets, Branch Protection, App-Konfiguration und den Reviewlauf auf dem Head getrennt, soweit der Zugriff reicht. Fehlt Zugriff, halte die unverifizierte Aussage fest. Sie ist kein Codefehler und senkt für sich den Confidence Score nicht. Fachliche Ermessensentscheidungen, Freigabebefugnis, Nachweiseignung und Zielbildabnahmen gehen an den unabhängigen Cross-Review. Nutze dort die autorisierten Primärquellen und Entscheidungen. Fordere für Bots keine Einsicht in private Linear-Unterlagen, lokale Mockups oder reale Organisationsdaten. Ein Checkstatus allein belegt weder Regelauswertung noch fachliche Abnahme.`,
  },
];

/** Invariantenregeln, mit Datei-Scopes und indirekter Prüfung nach G4. @type {ReviewRule[]} */
export const scopedRules = [
  {
    key: 'R1-integritaet',
    scopes: [
      'src/domain/integrity.ts',
      'src/state/CatalogContext.tsx',
      'src/adapters/**',
      'scripts/fetch-catalog.mjs',
    ],
    body:
      `Die SHA-256-Prüfung bezieht sich auf den rohen ArrayBuffer der ausgelieferten Datei, nicht auf das Parse-Ergebnis. Änderungen dürfen die Hash-Berechnung nicht auf serialisierte oder rekonstruierte Objekte umstellen, die Prüfung nicht überspringen und ihren Fehlerfall nicht stillschweigend schlucken. Ein Verstoß ist ein blockierender Befund.`,
  },
  {
    key: 'R2-quellregister',
    scopes: [
      'src/**',
      'scripts/**',
      'upstream-manifest.json',
    ],
    body:
      `Repository, Upstream-Pfade der Produktartefakte, Katalogschlüssel, erwartete OSCAL-Root-Typen und Lifecycle der Produktartefakte kommen ausschließlich aus src/domain/sourceRegistry.mjs. Begleitartefakte (jede andere .json-Datei unter MONITORED_UPSTREAM_ROOTS) entdeckt scripts/companion-artifacts.mjs im gepinnten Tree; ihr Root-Typ kommt aus dem Dokument, ihr Lifecycle ist preview bei bestandener Wurzel-, Versions- und gepinnter Schemaprüfung und sonst blocked-by-upstream, ihr artifactKey stammt beim Fetch für einen bereits getrackten Pfad aus upstream-manifest.json und sonst aus deriveCompanionArtifactKey. Der Guard prüft Begleitschlüssel auf Grammatik und Eindeutigkeit; die Schlüsselvergabe liegt beim Fetch. artifactKey und vorhandene catalogKey beginnen mit einem kleingeschriebenen ASCII-Buchstaben; danach sind nur kleingeschriebene ASCII-Buchstaben, Ziffern und Bindestriche erlaubt, das letzte Zeichen ist alphanumerisch. Melde jede Aufweitung dieser Grammatik, insbesondere eine führende Ziffer. Melde jede hartcodierte BSI-Repo-Angabe, jeden hartcodierten Upstream-Pfad und jede zusätzliche Fetch-Quelle außerhalb von sourceRegistry.mjs und scripts/security-guards.mjs. Ein Verstoß ist ein blockierender Befund. Eine Fetch-Quelle im Sinne dieser Regel ist ein Endpunkt, aus dem Anwendung oder Build-Pipeline Daten beziehen, die in das Produkt eingehen. Testcode fällt nicht darunter, solange die Anfrage das Testsystem nachweislich nicht verlässt: Der Egress-Guard in src/test/browser/browserEgressGuard.ts fängt in der Browser-Testlane jede Anfrage auf Playwright-Context-Ebene ab und bricht sie vor jeder Namens- oder Netzauflösung ab. Eine URL, die ausschließlich als Ziel eines absichtlich blockierten Egress-Nachweises dient, ist deshalb kein Befund — unabhängig davon, ob sie über eine Loopback-Adresse, einen abweichenden Port oder einen testinternen Canary-Header realisiert ist. Melde sie nur, wenn der Guard sie passieren lässt oder wenn Produktions- oder Build-Code sie benutzt. Verlange nicht, dass solche Nachweise gleichoriginig bleiben; ein Nachweis, der den Cross-Origin-Pfad des Guards ausführt, ist der stärkere und ausdrücklich gewollte. Die Fetch-Grenze in scripts/security-guards.mjs lässt nur das offizielle BSI-Repository, einen gepinnten Snapshot, registrierte Produktpfade, materialisierte Vokabularpfade und Begleitpfade zu, die unter MONITORED_UPSTREAM_ROOTS liegen und im gepinnten Tree stehen; melde jede Aufweitung. Für jeden PR, dessen Diff upstream-manifest.json enthält, gilt in scripts/catalog-sync-guard.mjs genau eine Regel: kein Diff-Pfad unter scripts/ oder .github/, altes und neues Manifest bestehen das v2-Schema mit offiziellem Repository, das neue Manifest passt zum Register im Head, der Snapshot ist gleich oder voraus, und verifySnapshotFiles prüft jede Datei gegen Tree, Blob und Inhalt, die Begleitmenge gegen die im Tree entdeckte Menge und den Lifecycle jedes Begleitartefakts gegen sein Prüfergebnis. Auto-Merge erhält nur der Lane-PR mit Branch chore/catalog-sync-<sha12>, exaktem Titel und einem Diff, der ausschließlich upstream-manifest.json ändert. Melde jede Ausnahme von dieser Regel, jede zusätzliche Sonderprüfung für einzelne Änderungsarten und jede Abschwächung der Snapshot-Verifikation als blockierenden Befund.`,
  },
  {
    key: 'R3-versionsautoritaet',
    scopes: [
      'src/domain/**',
      'src/adapters/**',
      'scripts/**',
    ],
    body:
      `metadata.oscal-version ist die einzige Versionsautorität. $schema darf gelesen, aber niemals zur Auswahl eines Schemas oder eines Codepfads benutzt werden. Schema-Pins (Asset-Name, Release-Tag, $id, SHA-256, Ablageort) leben nur in src/domain/oscalVersionMatrix.mjs. Ein Verstoß ist ein blockierender Befund.`,
  },
  {
    key: 'R4-keine-doppelten-registerfakten',
    scopes: [
      'src/domain/**',
      'src/adapters/**',
      'scripts/**',
    ],
    body:
      `Jeder Fakt hat genau einen Ort: Root-Typ mal Version und Schema-Pin in oscalVersionMatrix.mjs, Artefaktpfade und Lifecycle in sourceRegistry.mjs. Melde jede Kopie dieser Tabellen in Konstanten, Tests oder Skripten.`,
  },
  {
    key: 'R5-generierte-daten',
    scopes: [
      'public/**',
      '.gitignore',
      '.github/workflows/**',
    ],
    body:
      `catalog.json, catalog-wlan.json, catalog-metadata.json, catalog-wlan-metadata.json, vocabularies.json, vocabularies-metadata.json und upstream-sources-metadata.json unter public/data/ werden zur Build-Zeit erzeugt und dürfen nie eingecheckt werden. Melde jede Änderung an .gitignore, die diese Einträge entfernt oder aufweicht. Ein Verstoß ist ein blockierender Befund.`,
  },
  {
    key: 'R6-coverage-schwellen',
    scopes: ['vite.config.ts'],
    body:
      `Die Coverage-Schwellen in vite.config.ts (lines, branches, functions, statements) dürfen nicht gesenkt werden. Ein Diff, der einen dieser Werte herabsetzt, ist ein blockierender Befund — auch wenn die CI grün ist.`,
  },
  {
    key: 'R7-kolokierte-tests',
    scopes: [
      'src/domain/**',
      'src/adapters/**',
      'scripts/**',
    ],
    body:
      `Logik in src/domain/, src/adapters/ und scripts/ braucht kolokierte Tests in einer *.test.ts neben der Datei. Neue oder geänderte Verzweigungen ohne Testabdeckung sind ein Befund; benenne die konkrete unabgedeckte Verzweigung.`,
  },
  {
    key: 'R8-actions-pinning',
    scopes: ['.github/workflows/**', '.github/actions/**'],
    body:
      `Jede fremde GitHub Action wird auf einen vollständigen 40-stelligen Commit-SHA gepinnt, mit der Version als nachgestelltem Kommentar. Tag- oder Branch-Referenzen sind ein blockierender Befund. Self-Repository-Referenzen der Form $/ lösen dagegen auf den unveränderlichen Commit auf, der den Workflow ausführt, und tragen deshalb keinen externen Ref; lokale Composite Actions verwenden ausschließlich diese Form, nie die arbeitsbereichsrelative Form ./. Workflow-Berechtigungen bleiben minimal, und Checkout-Schritte ohne Push-Bedarf setzen persist-credentials: false.`,
  },
  {
    key: 'R9-vite-env-oeffentlich',
    scopes: [
      'src/**',
      'vite.config.ts',
      '.github/workflows/**',
      '.env.local.example',
    ],
    body:
      `Alles mit VITE_-Präfix landet im ausgelieferten Bundle und ist damit öffentlich. Melde jeden Versuch, ein Secret, einen Token oder einen API-Schlüssel über eine VITE_-Variable zu führen. Die VITE_IMPRESSUM_*-Felder sind bewusst öffentlich. Ein Verstoß ist ein blockierender Befund.`,
  },
  {
    key: 'R10-basispfad',
    scopes: ['src/**', 'index.html'],
    body:
      `Die App läuft in Produktion am Domain-Root /; BUILD_BASE überschreibt die Deployment-Basis. Asset-, Daten- und Routenpfade werden über import.meta.env.BASE_URL gebildet. Ein absoluter Pfad, der mit / beginnt, umgeht die konfigurierte Basis, bricht jedes Deployment unter einem Unterpfad und ist ein Befund.`,
  },
  {
    key: 'R11-tailwind-ohne-postcss',
    scopes: [
      'postcss.config.*',
      'tailwind.config.*',
      'package.json',
      'vite.config.ts',
    ],
    body:
      `Tailwind CSS v4 läuft ausschließlich über das Vite-Plugin @tailwindcss/vite. Eine PostCSS-Konfiguration oder eine tailwind.config.js ist ein blockierender Befund, kein Stilthema.`,
  },
  {
    key: 'R12-importalias',
    scopes: ['src/**/*.ts', 'src/**/*.tsx'],
    body:
      `Projektinterne Imports in src/**/*.ts und src/**/*.tsx nutzen den Alias @/. Melde dort relative Importpfade, die das eigene Verzeichnis verlassen. Außerhalb von src/ gilt die Regel nicht: Node-Wartungs- und Build-Skripte unter scripts/ laufen ohne Vite und ohne tsconfig-Aliasauflösung, @/ ist dort nicht auflösbar. Sie binden gemeinsame Fakten deshalb über einen relativen Pfad auf ein reines .mjs-Modul ein — etwa ../src/domain/sourceRegistry.mjs, ../src/domain/oscalVersionMatrix.mjs oder ../src/domain/class2ImportLimits.mjs. Das ist der vorgesehene Weg und kein Befund.`,
  },
  {
    key: 'R13-deutsche-oberflaeche',
    scopes: [
      'src/features/**',
      'src/components/**',
      'src/app/**',
      'index.html',
    ],
    body:
      `Die Oberfläche und alle sichtbaren Texte sind deutsch, mit korrekten Umlauten und ß. Melde englische UI-Strings und ASCII-Ersatzschreibweisen wie "fuer" oder "Loeschen".`,
  },
  {
    key: 'R14-doku-folgt-verhalten',
    scopes: ['src/**', 'scripts/**'],
    body:
      `Ändert der Diff dokumentiertes Verhalten, muss die betroffene Datei unter docs/ oder README.md mitgeändert werden. Prüfe die inhaltliche Richtigkeit der Doku-Änderung, nicht nur ihr Vorhandensein. Fehlt sie, benenne konkret den Abschnitt, der jetzt falsch ist.`,
  },
  {
    key: 'R15-verlustfreies-dokumentmodell',
    scopes: ['src/**'],
    body:
      `source trägt den vollständigen geparsten OSCAL-Quellgraphen; view ist eine daraus abgeleitete Projektion und darf die dokumentierten Sichtfilter anwenden. Prüfe Änderungen an Import, Writer und Export: Ein Verlust oder eine unbeauftragte Normalisierung von Quellfeldern, unbekannten Inhalten, fremden Namespaces oder Array-Reihenfolgen ist blockierend. Ein Writer, der das Dokument aus sichtbaren Formularfeldern oder view rekonstruiert und dadurch nicht angezeigte Inhalte verliert, ist ebenfalls blockierend. Ein No-op erhält Quellgraph und Identitätsmetadaten nach docs/OSCAL_ROUND_TRIP.md; Unterschiede allein in der ursprünglichen JSON-Textformatierung sind kein Verlust des geparsten Graphen. Fachliches Schreiben ändert ausschließlich die beauftragten Inhalte und die nach docs/PERSISTENCE.md rootmodellspezifisch fortzuschreibenden Metadaten. Eine pauschale Neuvergabe aller Root-UUIDs oder eine Änderung von localId durch fachliches Schreiben verletzt diesen Vertrag. Verlange für einen berührten Writer den No-op-Nachweis und einen Edit-Fall, der unbekannte Inhalte erhält.`,
  },
  {
    key: 'R16-fehlerpfade',
    scopes: ['src/**'],
    body:
      `Jeder neue oder geänderte Netzwerk-, Parse-, Worker-, Speicher- und Exportpfad hat einen definierten terminalen Fehlerzustand. Prüfe insbesondere Worker-Abbruch und Timeout, Quota, konkurrierende Änderungen, fehlgeschlagene Transaktionen und Exportfehler. Ein hängender Ladezustand, ein Erfolgssignal vor erfolgreichem Commit, das Verwerfen ungespeicherter Eingaben nach einem Fehler oder das Verschlucken eines Speicher- oder Konfliktfehlers ist ein blockierender Befund. Fehlerdiagnosen bleiben nach dem Klasse-2-Vertrag redigiert. Ein Negativnachweis löst den betroffenen Fehler aus und prüft Fehlerzustand, erhaltene Eingaben und unveränderten Speicherbestand; ein bloß gemockter Erfolg belegt diesen Pfad nicht.`,
  },
  {
    key: 'R17-oscal-belegen',
    scopes: [
      'src/domain/**',
      'src/adapters/**',
      'scripts/**',
      'docs/**',
    ],
    body:
      `Normative Aussagen über OSCAL werden gegen usnistgov/OSCAL belegt, gepinnt auf Tag oder Commit. Die vendorten, SHA-256-gepinnten Schemata und src/domain/oscalVersionMatrix.mjs sind für Struktur- und Versionsfragen maßgeblich. Behaupte nichts über OSCAL aus dem Gedächtnis; was du nicht gegen diese Quellen belegen kannst, formulierst du als Frage statt als Befund.`,
  },
  {
    key: 'R18-go-oscal-korpus',
    scopes: [
      'scripts/verify-upstream-oscal.mjs',
      'scripts/verify-upstream-oscal.test.ts',
      'src/domain/sourceRegistry.mjs',
      'upstream-manifest.json',
      '.github/workflows/validate.yml',
      'docs/OSCAL_VALIDATION.md',
    ],
    body:
      `Der unabhängige go-oscal-Korpuslauf nutzt ausschließlich statisch gepinnte Release-Artefakte, den gepinnten BSI-Snapshot und Registry- beziehungsweise Manifest-Fakten. Nicht gesperrte Produktartefakte müssen die Schema-Prüfung bestehen; blocked-by-upstream muss bei Produktartefakten scheitern, ein bestandener Sperreintrag ist ein Entsperrungskandidat. Begleitartefakte werden nicht ausgeliefert; ihr Lifecycle folgt aus der gepinnten Ajv-Prüfung beim Fetch. Bei ihnen ist ein abweichendes go-oscal-Urteil als companion-validator-disagreement und eine nicht vorbereitbare Eingabe als companion-not-checked sichtbar, ohne den Lauf zu blockieren. Es gibt keine Diagnosesignatur-Policy und keine Aggregat-Zerlegung. Fehlende oder nicht auswertbare Werkzeugergebnisse sowie Ausführungsfehler bleiben für alle Artefakte blockierende, redigierte Werkzeugfehler, nie Schemaergebnisse. Eine temporäre Werkzeugkopie darf allein eine stringförmige Top-Level-$schema-Direktive entfernen, um den bestätigten go-oscal-Modelldetektor-Defekt zu umgehen; die verifizierten Upstream-Bytes und metadata.oscal-version bleiben unverändert.`,
  },
  {
    key: 'R19-stufe-3-schemavalidierung',
    scopes: [
      'src/domain/oscalSchemaBundle.ts',
      'src/domain/oscalSchemaValidation.ts',
      'src/domain/oscalClass2Import.ts',
      'src/workers/**',
      'scripts/verify-oscal-schemas.mjs',
      'scripts/sync-oscal-schemas.mjs',
      'schemas/**',
      '.gitattributes',
      'vite.config.ts',
      '.github/workflows/validate.yml',
    ],
    body:
      `Stufe 3 validiert im Modul-Worker mit ajv 8.20.0 gegen die eingecheckten NIST-Schemas unter schemas/oscal/. Verbindlich: Die Zelle kommt ausschließlich aus dem Schema-Pin der Stufe 2, nie aus Dokumentinhalt, und es gibt keinen Fallback auf eine Nachbarversion. src/domain/oscalSchemaBundle.ts führt je Zelle ein ausgeschriebenes import()-Literal; ein aus Daten oder Template zusammengesetzter Importpfad ist ein blockierender Befund. Zum Laufzeitbezug gilt die Grenze genau so: Ein Schema-, Validator- oder Constraint-Bezug von einer FREMDEN Origin zur Laufzeit ist ein blockierender Befund — insbesondere github.com (Release-Asset) und csrc.nist.gov (die $id der Schemas). Der lazy import() des ausgewählten Schema-Chunks von DERSELBEN Origin ist dagegen der vorgesehene Weg und kein Befund; er ist die Voraussetzung dafür, dass nicht alle 30 Schemas im Worker liegen. Eine Dokumentations- oder Kommentaraussage, die jeden Laufzeit-Netzbezug ausschließt statt nur den fremd-originbezogenen, ist ihrerseits ein Befund. validateFormats bleibt false, allErrors bleibt false, unicodeRegExp wird nicht gesetzt — ein Abschalten von unicodeRegExp lässt jedes OSCAL-Dokument am TokenDatatype-Muster scheitern und ist ein blockierender Befund. Ajvs message und params dürfen keine Diagnose erreichen; übernommen werden nur der Keyword-abgeleitete projekteigene Code und der redigierte instancePath, unbekannte Segmente werden zum Platzhalter. Ein nicht in der Keyword-Positivliste geführter Befund wird OSCAL_VALIDATOR_OUTPUT_UNRECOGNIZED, eine nicht ladbare oder nicht kompilierbare Zelle OSCAL_SCHEMA_UNAVAILABLE; Stufe 3 darf nie übersprungen oder als bestanden ausgewiesen werden. npm run verify-oscal-schemas ist das netzfreie CI-Gate über SHA-256, $id, draft-07 und die Abwesenheit ungepinnter Dateien unter schemas/oscal/; ein fetch in scripts/verify-oscal-schemas.mjs, ein Entfernen dieses CI-Schritts, ein Entfernen von worker.format: 'es' aus vite.config.ts oder ein Aufweichen von .gitattributes (schemas/oscal/** -text) ist jeweils ein blockierender Befund. Eine Laufzeit-Hashprüfung der gebündelten Schemas wird nicht verlangt: Der Bundler transformiert die Bytes, ein mitgeliefertes Soll würde sich selbst bestätigen.`,
  },
  {
    key: 'R20-stufe-5-referenzgraph',
    scopes: [
      'src/**',
      'scripts/verify-upstream-oscal.mjs',
      'scripts/oscal-domain-bridge.mjs',
      'tsconfig.app.json',
      'tsconfig.node.json',
      'docs/OSCAL_VALIDATION.md',
      'docs/INTEGRITY.md',
    ],
    body:
      `Stufe 5 ist der Referenzgraph in src/domain/referenceGraph*.ts auf Basis von src/domain/referenceResolution.ts. Verbindlich: Die Formentscheidung ueber einen OSCAL-Referenz-href fuer diesen Graphen faellt einschliesslich der aufrufenden Schichten ausschliesslich in referenceResolution.ts — ein Fragmentvergleich (startsWith('#')), ein Protokollvergleich, eine URL-Normalisierung oder eine Pfadaufloesung ausserhalb dieses Moduls ist ein blockierender Befund. Die eigenstaendige Profile-Importkette fuer die About-Provenienz in src/domain/catalogLineage.mjs ist eine eng begrenzte Ausnahme: Sie prueft das lokale Importfragment gegen back-matter.resources und normalisiert einen relativen rlinks.href oder einen relativen Import-href ausschliesslich ueber resolveRelativeRepoPath relativ zum Profilpfad; ein Treffer zaehlt nur fuer einen Pfad unter MONITORED_UPSTREAM_ROOTS, der als validiertes Katalogdokument desselben gepinnten BSI-Trees vorliegt. Absolute URIs, Wurzelpfade und Fragmente werden dort nie aufgeloest. Diese Projektion erlaubt keine Netzabrufe, keine weitere URL-Normalisierung und keine heuristische Zielsuche und ersetzt keine Stufe-5-Referenzaufloesung. Externe Ziele werden nie aufgeloest, und kein Ziel wird ueber Dateinamen, Titelaehnlichkeit oder Fremd-Namespace-props (etwa catalog_uuid) zugeordnet; eine solche Heuristik ist ein blockierender Befund. Dokumentuebergreifende Aufloesbarkeit entsteht nur durch eine ausdrueckliche Bindung des Aufrufers; der CI-Lauf uebergibt keine. Ein Knoten traegt immer Dokumentidentitaet plus lokale ID — eine kontextlose ID-Aufloesung oder ein Ausweichen auf einen anderen geladenen Katalog ist ein blockierender Befund, weil control/@id nur lokal eindeutig ist. Die vier Zustaende resolved, unresolvable, not-evaluable und die fachliche Aussage no-relationship bleiben getrennt; ein relatives oder externes Ziel darf nie als Referenzfehler gezaehlt werden, und no-relationship erzeugt nie eine Kante. Alle Befunde entstehen ueber createOscalDiagnostic mit stage 'reference'; ein zweites Diagnosemodell, eine eigene Severity-Skala oder ein href-, ID- oder sonstiger Dokumentwert in einer Diagnose oder CI-Ausgabe ist ein blockierender Befund. Die CI-Politik bleibt fail-closed fuer supported-Artefakte; preview, draft und blocked-by-upstream duerfen sichtbar, aber nicht blockierend sein und nie als abschliessend bewertet erscheinen. Allowlist-Eintraege binden an Diagnosesignatur UND Snapshot-Commit und laufen bei Aenderung von Snapshot oder Pfad aus; eine Aufweichung dieser Bindung ist ein blockierender Befund. erasableSyntaxOnly muss in tsconfig.app.json und tsconfig.node.json gesetzt bleiben und der Aliashook in scripts/oscal-domain-bridge.mjs auf src/ beschraenkt: Ohne beides bricht die CI-Lane oder laedt Code ausserhalb des Quellbaums.`,
  },
  {
    key: 'R21-dokumentierte-versionen',
    scopes: [
      'docs/ARCHITECTURE.md',
      'scripts/verify-documented-versions.mjs',
      '.github/workflows/validate.yml',
      'package.json',
    ],
    body:
      `Der Toolchain-Vertrag der Browser-Testlane in docs/ARCHITECTURE.md — die Pin-Tabelle mit der Kopfzeile "Abhängigkeit | Pin | Lizenz | Zweck" und der Absatz zur Chromium-Bindung — wird von scripts/verify-documented-versions.mjs am installierten Stand geprüft: exakte Pins in package.json, identische Pins für das Vitest-Trio, die von der playwright-Installation aufgelöste playwright-core-Version samt Chromium-Eintrag sowie die Abwesenheit von Versionsliteralen im Abschnitt; der Schritt läuft als npm run verify-documented-versions im Job guard für jeden Scope vor der Scope-Entscheidung und vor Lint (.github/workflows/validate.yml). Weder der geprüfte Abschnitt noch der Cache-Kommentar vor dem Schritt Restore Playwright browser cache in .github/workflows/validate.yml trägt ein aus den Manifesten abgeschriebenes Versionsliteral. Melde als blockierenden Befund, wenn ein Diff diesen Schritt entfernt, seinen Fehlschlag folgenlos macht, eine geprüfte Zusage ersatzlos aus der Dokumentation streicht oder ein Versionsliteral in den geprüften Abschnitt oder den Cache-Kommentar einführt. Der Guard ist fail-closed und schlägt auch fehl, wenn Überschrift, Kopfzeile, Tabellenzeile oder Satzform nicht mehr auffindbar sind; eine Umformulierung, die das auslöst, ist kein Befund, solange der Vertrag im selben Diff wieder prüfbar wird.`,
  },
  {
    key: 'R22-greptile-check-run',
    scopes: [
      '.github/workflows/greptile-review-nudge.yml',
      'scripts/greptile-review-nudge.mjs',
      'docs/ARCHITECTURE.md',
    ],
    body:
      `Der Workflow .github/workflows/greptile-review-nudge.yml stellt den Anbieter-Check "Greptile Review" auf Pull Requests her, die Greptile vor der Auslösung wegen leeren Reviewumfangs überspringt — der Regelfall bei einem Diff, der nur package-lock.json ändert. Er erzeugt diesen Check nie selbst, sondern setzt allein die Erwähnung, die Greptile zu einem echten Review bewegt. Ein Diff, der den Job so umbaut, dass er selbst einen Check-Run namens "Greptile Review" postet oder den Job so benennt, täuscht Reviewabdeckung vor und ist ein blockierender Befund. Ebenso blockierend: die Auslösebedingung von der Abwesenheit des Check-Runs auf dem Head-SHA auf den englischen Statustext von Greptile umzustellen (der Anbietertext ist undokumentiert und jederzeit änderbar), den Autorenfilter auf greptile-apps[bot] zu entfernen oder aufzuweiten, den Trigger von issue_comment auf pull_request_target zu wechseln, den PR-Head statt des Default-Branches auszuchecken, oder die Job-Berechtigungen über contents/checks/pull-requests lesend plus issues schreibend hinaus anzuheben. Die Markerbindung an den Head-SHA verhindert Mehrfacherwähnungen je Head und muss erhalten bleiben; ebenso das absteigende Sortieren beim Kommentarabruf, ohne das der eigene Marker bei mehr als hundert Kommentaren jenseits der ersten Seite läge. Dass der Workflow im einführenden Pull Request nicht läuft, ist kein Befund: issue_comment feuert nur von der Default-Branch-Fassung. Ob der Anbieter-Check für den Zielbranch vorgeschrieben ist, ergibt das aktive Ruleset nach G6.`,
  },
  {
    key: 'R23-sonar-analysekonfiguration',
    scopes: [
      'sonar-project.properties',
      '.github/workflows/sonar.yml',
      '.github/workflows/validate.yml',
      'scripts/sonar-token-guard.mjs',
      'scripts/verify-coverage-report.mjs',
    ],
    body:
      `sonar-project.properties, .github/workflows/sonar.yml, .github/workflows/validate.yml, scripts/verify-coverage-report.mjs und scripts/sonar-token-guard.mjs bestimmen aus dem PR-Head heraus, was SonarQube ueberhaupt misst — ein Pull Request kann sich darueber selbst eine Gate-Ausnahme erteilen. Alle fünf Pfade brauchen deshalb ein Agenten-Cross-Review; ein Bot-Approval allein begruendet hier keine Merge-Faehigkeit. Die Analyse läuft auf zwei Wegen: validate.yml trägt den Job sonarqube für Pull Requests mit full und manifest_only, der den Coverage-Report des Jobs coverage als Artefakt uebernimmt, sonar.yml den Push-Pfad fuer main und develop mit eigenem Coverage-Lauf. Verbindlich: sonar.coverage.exclusions bildet den Messbereich von vite.config.ts ab und geht nicht darueber hinaus — ein Muster, das von Vitest gemessene Quellen ausschliesst, ist ein blockierender Befund, weil es Zeilen aus dem new_coverage-Gate nimmt, fuer die die Coverage-Schwellen weiter gelten. Jede Aufweitung von sonar.cpd.exclusions oder sonar.coverage.exclusions nennt im Diff ihren Grund und bleibt so eng wie technisch moeglich. Blockierender Befund ist jeder Diff, der die Ausloeser eines der beiden Workflows einengt, die Analyse für einen Push auf main oder develop oder einen Code-PR überspringt, den Scanner-Schritt entfernt, oder die Kette aus Coverage-Lauf, LCOV-Abgleich mit coverage-final.json, Artefakt-Upload in coverage und SHA-256-Prüfung nach dem Download im Job sonarqube unterbricht — ohne diesen Report misst SonarQube den neuen Code als vollstaendig ungedeckt. Ebenso blockierend: den Coverage-Lauf in coverage auf npm run test ohne Schwellen zurueckzustellen. Nur docs_only darf ohne Produktprüfungen und Sonar bestehen. Der Guard bestimmt vor Lint den vollständigen Drei-Punkt-Diff regulärer Dateien mit beiden Seiten jeder Umbenennung. Nur README.md, docs/**/*.md außer docs/REVIEW_INVARIANTS.md und docs/assets/**/*.png einschließlich direkter Kinder sind zulässig. Leere oder fehlerhafte Diffs ergeben full. Bei docs_only müssen die Doku-Tests bestehen und coverage, execution und sonarqube übersprungen sein. Für full und manifest_only verlangt validate bei PRs alle vier Jobs erfolgreich und einen positiven Gate-Nachweis nach erfolgreichem Scan mit sonar.qualitygate.wait=true und sonar.qualitygate.timeout=300. Fehlende Nachweise und jede Aufweichung dieser Bedingungen blockieren. Der Scanner erhält das Secret nur bei PRs aus dem eigenen Repository. Bei Forks ohne Token meldet scripts/sonar-token-guard.mjs den Scan-Skip sichtbar und validate blockiert den Code-PR. Der Guard erhaelt ausschliesslich das Ergebnis des Vergleichs secrets.SONAR_CI != '' als SONAR_TOKEN_AVAILABLE, nie den Tokenwert: Er stammt bei einem Pull Request wie die Workflow-Datei aus dem PR-Head und ist damit vom Beitragenden bestimmbar. Ein Diff, der SONAR_TOKEN in die Umgebung eines Schritts legt, der Code aus dem Repository ausfuehrt, ist ein blockierender Befund; das Secret gehoert allein in den gepinnten Scanner-Schritt.`,
  },
  {
    key: 'R24-doku-ist-zustand',
    scopes: ['docs/**', 'README.md'],
    body:
      `Dokumentation unter docs/** und in README.md beschreibt ausschließlich den Ist-Zustand: Zulässig ist nur ein Satz, der einen aktuellen, gegen Code oder Konfiguration nachprüfbaren technischen Fakt nennt — Dateipfad, Verhalten, Konfigurationswert, Grenze oder Bedingung. Ein Satz, der Entstehungsgeschichte erzählt, eine verworfene Alternative darstellt oder eine Kontrastformulierung ohne eigenen Faktengehalt an dieser Stelle trägt, ist ein Befund. Eine Begründung ist nur zulässig, wenn sie einen nicht offensichtlichen Constraint trägt, und dann als knappe Tatsachenaussage, nicht als Erzählung. docs/REVIEW_INVARIANTS.md ist aus scripts/review-policy.rules.mjs erzeugt; ein Befund dort zeigt auf den Regeltext in scripts/review-policy.rules.mjs, nie auf die generierte Ausgabe.`,
  },
  {
    key: 'R25-gestaltungssystem',
    scopes: [
      'src/components/**',
      'src/features/**',
      'src/app/**',
      'src/index.css',
    ],
    body:
      `Rohwerte für Farbe, Schriftgröße, Laufweite, Radius, Schatten, Bewegung und Touchziel stehen nur in src/index.css (@theme); die ESLint-Regel design-system/no-off-system-classes prüft die Klassen in UI-Dateien. Prüfe im Review, was die Regel nicht messen kann. Bedeutungsregel: Eine Farbe ohne Datenbedeutung ist Schiefer; eine neue Statusfarbe ohne dokumentierte Datenbedeutung ist ein Befund. Dokument-, Prüf- und Migrationszustände sind ebenfalls Datenbedeutungen; ihre Farbe ersetzt weder Text noch zugängliche Kennzeichnung. Auswahlregel: Petrol heißt Auswahl, Neutral heißt Bedienung, Dunkel gehört der Kopfzeile; ein aktiver Umschalter ist ein Petrol-Glyph auf Petrol-Lasur, kein gefülltes Primärquadrat. Rechts steht genau ein Panel; Filter und Detail gleichzeitig rechts sind ein Befund. Panelköpfe ab md sind 51px hoch (h-panel-head), damit die Haarlinien über alle Panels durchlaufen. Flächen trennen sich durch 1-px-Haarlinien, nie durch Schatten oder farbige Seitenkanten. Kennungen (Control-IDs, UUIDs, Hashes) stehen in IBM Plex Mono (font-mono), Katalogwerte wie MUSS, normal-SdT oder ORP.1.A3 erscheinen exakt wie veröffentlicht, nie übersetzt, umgeschrieben oder abgekürzt. Jede Zahl, die Umfang beschreibt, steht in tabular-nums. Menüs und Umschalter tragen nur Beschriftung und Daten, keine Erklär- oder Herkunftsprosa. Farbe ist nie das einzige Signal: Status trägt immer Text oder ein zugängliches Label, Links im Fließtext sind unterstrichen. Hover ist Füllung, nie Deckkraft oder Skalierung. Der Fokusring bleibt auf jedem bedienbaren Element sichtbar.`,
  },
  {
    key: 'R26-datenklassen-vertrauen',
    scopes: ['src/**', 'docs/INTEGRITY.md', 'docs/PERSISTENCE.md'],
    body:
      `Bei Änderungen an Laden, Übernahme, Speicherung oder Vertrauensanzeigen bleiben Klasse 1 und Klasse 2 strukturell getrennt. Klasse-1-Inhalte erhalten im Arbeitsbereich weder Store noch Inhaltsindex oder Backup-Kopie; zulässig ist die artifactKey-Referenz. Eine Übernahme erfolgt ausschließlich nach dem Lifecycle- und Kopiervertrag in docs/PERSISTENCE.md als eigenes Klasse-2-Dokument; derivedFrom dokumentiert Herkunft, verleiht aber keine BSI-Verifikation. Schemavalidität, Herkunft, Ressourcenhash und menschliche Freigabe sind unterschiedliche Aussagen. Blockierend ist ein Pfad, der eigene oder lokal geänderte Dokumente als BSI-verifiziert anzeigt oder sie dem Klasse-1-Manifest-/Hashpfad unterstellt. Negativnachweis: Ein schemavalides, lokal geändertes Dokument bleibt Klasse 2 und unverifiziert; seine Herkunftsangabe bleibt davon getrennt.`,
  },
  {
    key: 'R27-klasse-2-egress',
    scopes: ['src/**', 'index.html', 'vite.config.ts', 'docs/PERSISTENCE.md', 'docs/FILTERING.md'],
    body:
      `Bei Änderungen an Suche, Filtern, Routing, Diagnosen oder Netzpfaden dürfen Klasse-2-Inhalte das Werkzeug ausschließlich über einen ausdrücklich vom Menschen ausgelösten Export verlassen. Klasse-2-Dokumentwerte, zugehöriger Freitext, Bearbeiternamen und Klasse-2-Suchbegriffe gelangen weder in URL-Pfad/Query/Fragment, Logs, Telemetrie, öffentliche Suchindizes noch in automatische Requests. Ein Request zur eigenen Origin mit solchen Werten verletzt die Grenze ebenfalls. Gemischte Filter serialisieren ausschließlich ausdrücklich freigegebene Klasse-1-Werte; Klasse-2-Suche und ihre Indizes bleiben getrennt und flüchtig im Arbeitsspeicher. Das Laden statischer App-, Schema- und Klasse-1-Daten ohne Nutzerdaten ist kein Egress-Befund. Blockierend ist jeder belegte Abflusspfad. Negativnachweis: Sentinelwerte in Klasse-2-Quelle, Suche und Filtern bleiben bei Navigation, Fehlern und Bereichswechseln aus URL, Logs und ausgehenden Requests fern; der Browsernachweis läuft unter dem Egress-Guard.`,
  },
  {
    key: 'R28-verbund-identitaet',
    scopes: ['src/**', 'docs/PERSISTENCE.md'],
    body:
      `Bei Änderungen an Referenzauflösung, Speicherung, Auswahl, Suche oder Caches gilt die Dokumentidentität zusammen mit ihrem Verbundkontext. localId ist der stabile, vom Werkzeug vergebene Speicherschlüssel; eine importierte Root-UUID oder gleiche Control-ID darf keine Ersetzung, Zusammenführung oder Bindung begründen. Dokumentübergreifende Referenzen benötigen ausdrückliche Bindungen nach docs/PERSISTENCE.md und R20; lokale Bindungen dürfen den Informationsverbund nicht verlassen. Ein Fallback auf das erste passende Dokument, einen anderen Verbund oder Katalog ist blockierend. Negativnachweis: Zwei Verbünde mit gleichen Control-IDs und kollidierenden importierten UUIDs bleiben bei Lesen, Bearbeiten, Löschen und Restore getrennt; Fremdzuordnungen werden vor dem Schreiben abgewiesen.`,
  },
  {
    key: 'R29-speicherung-wiederherstellung',
    scopes: ['src/**', 'docs/PERSISTENCE.md'],
    body:
      `Bei Änderungen an Schreiben, Autosave, Backup, Restore oder Speicher-Migration gilt der Transaktions- und Konfliktvertrag in docs/PERSISTENCE.md. Dokument, betroffener Entwurf und geänderte Bindungen werden atomar geschrieben; veraltete Dokument- und Entwurfsvergleichswerte überschreiben keine neuere Arbeit. Quota oder Abbruch hinterlässt den Vorzustand, niemals eine Teilübernahme. Ein erfolgreich erzeugter Backup-Export eines unterstützten Speicherschemas ist mit dem zugesagten Format und seinen Eingangsgrenzen wiederherstellbar. Der Gesamtexport aus einer Datenbank mit höherer storageSchemaVersion reicht nach docs/PERSISTENCE.md §10 unbekannte Felder und Stores ohne Interpretation durch; die ältere Anwendung lehnt seine Wiederherstellung nach §11 vollständig ab. Diese Ablehnung ist kein Befund gegen die Wiederherstellbarkeit. Die Meldung mit Handlungsempfehlung folgt §10. Speicher-Migrationen ändern weder OSCAL-source, OSCAL-Version noch Dokumentidentität oder localId; eine neuere Speicherversion wird nicht schreibend uminterpretiert. Jeder Bruch ist blockierend. Negativnachweise: Transaktionsabbruch, Quota und konkurrierende Tabs erhalten den gültigen Bestand; Export–Restore–Vergleich prüft auch Entwürfe und Bindungen; ein defekter Migrationsdatensatz rollt die gesamte Migration zurück.`,
  },
  {
    key: 'R30-entwurf-backup-export',
    scopes: ['src/**', 'docs/PERSISTENCE.md', 'docs/OSCAL_VALIDATION.md', 'docs/OSCAL_ROUND_TRIP.md'],
    body:
      `Bei Änderungen an Dokumentzuständen, Validierung oder Ausgabe bleiben importiertes Dokument, lokaler Entwurf und exportfähiges OSCAL getrennt. Ein unvollständiger Entwurf bleibt nach den Ressourcen- und Objektgraphgrenzen lokal speicherbar und im Workspace-Backup sicherbar; er wird nicht als valides OSCAL ausgegeben. Vor einem regulären OSCAL-Export wird das tatsächlich erzeugte Artefakt über die dafür verbindliche Kette geprüft, nicht lediglich sein Eingabedokument. Nicht verfügbare Constraint- oder Referenzprüfungen erscheinen als solche, niemals als bestanden; aus Schemavalidität folgt keine fachliche Freigabe. Envelope, lokale Bindungen und Werkzeugmetadaten gelangen nicht versehentlich in das OSCAL-Dokument. Blockierend sind Entwurfsverlust, ein Validierungsbypass oder eine falsche Prüfungsaussage. Negativnachweis: Ein unvollständiges Profil übersteht Backup/Restore, scheitert am regulären OSCAL-Export; ein durch den Exporter beschädigtes Artefakt wird trotz gültiger Eingabe abgewiesen.`,
  },
  {
    key: 'R31-fachliche-aussagegrenzen',
    scopes: ['src/**', 'docs/**', 'README.md'],
    body:
      `Bei Änderungen an Geltung, Umsetzung oder Abweichungsstatus unterscheide Scope-Abgrenzung, außerhalb der Profilselektion oder des Pakets, ohne Status, fachlich begründet nicht anwendbar sowie erfüllte und nicht erfüllte Anforderung. Erhalte Wortlaut, Anforderungsidentität, Kontext, Rollen und widersprechende by-component-Aussagen. Eine Control-Aggregation benötigt eine dokumentierte und getestete Regel. planned, partial, alternative und unbekannte Werte begründen allein keine vollständige Erfüllung. implemented ist eine Umsetzungsaussage, deren Prüfung separat belegt wird. Bei der methodischen Fallführung nach BSI 300-1 §4.1 braucht Nicht-Anwendbarkeit einen begründeten funktionalen Ausschluss oder eine fehlende zugrunde liegende Komponente. MUSS-Lücken verlangen Erfüllungsmaßnahmen. SOLLTE braucht temporär mit Begründung, absehbarem Plan und Leitungsbehandlung des Restrisikos oder dauerhaft mit expliziter Risikobetrachtung und den zugeordneten elementaren Gefährdungen. Ein rein temporärer Fall verlangt den gesonderten Pfad nach R41/R42. KANN bleibt optional. R32 schützt verlustfreie Fremdimporte. Blockiere fälschlich behauptete Erfüllung, Nicht-Anwendbarkeit oder Prüfung und jede Ersetzung einer MUSS-Maßnahme durch Risikoakzeptanz. Lege eine Prüftabelle aus Anwendbarkeit, Status und Modalverb mit mindestens einem widersprüchlichen Komponentenpaar sowie temporärer und dauerhafter SOLLTE-Lücke vor.`,
  },
  {
    key: 'R32-projektsemantik-fremdinhalte',
    scopes: ['src/**', 'docs/PROJECT_PROPS.md'],
    body:
      `Bei Änderungen an Import, Property-Reader, Writer oder Export ist src/domain/projectProps.ts die einzige Runtime-Quelle der Projektsemantik; docs/PROJECT_PROPS.md definiert den zugehörigen Vertrag. Fremde Namespaces werden nicht nach Namensähnlichkeit interpretiert. Unbekannte Namen im Projektnamespace bleiben erhalten und sperren den betroffenen semantischen Schreibpfad; Lesen, No-op-Export und Backup reichen sie gemäß Vertrag durch. Offene OSCAL-Vokabulare rechtfertigen keine Umdeutung unbekannter Tokens in einen bekannten Standardstatus. Projektpflichten für lokal gesetzte Werte verschärfen nicht rückwirkend die NIST-Schemavalidität eines Fremdimports. Blockierend sind Inhaltsverlust, Namespace-Verwechslung und eine als Schemafehler ausgegebene reine Authoringpflicht. Negativnachweis: Ein schema- und importgültiges Fremddokument mit not-applicable ohne remarks bleibt lesbar, während lokales Setzen die Projekt-Begründungspflicht prüft; ein fremdes gleichnamiges Property erzeugt keine Projektsemantik.`,
  },
  {
    key: 'R33-nachweise-berichte',
    scopes: ['src/**', 'index.html', 'docs/PERSISTENCE.md'],
    body:
      `Bei Änderungen an Anhängen, Vorschauen, Freitext-Rendering oder Berichten bleiben Inhalte unvertraut. Eingebettetes base64, Markdown, HTML, SVG und Links dürfen weder aktive Fremdinhalte ausführen noch zur Vorschau automatisch Netzressourcen auflösen. Darstellung und Download verwenden sichere Ausgabegrenzen und die gemeinsamen Ressourcenlimits auch vor dem Dekodieren; Hashvergleich einer Ressource verleiht ihrem Inhalt keine Ausführungserlaubnis. Exportumfang und Nachweisbeigaben entsprechen der ausdrücklich gewählten Auswahl und dem aktiven Verbund; CSV-Zellen aus Nutzereingaben dürfen in Tabellenkalkulationen keine Formeln aktivieren. Blockierend sind Inhaltsausführung, ein durch Nachweisinhalte oder Berichtswerte ausgelöster automatischer Request oder ein Export fremder bzw. nicht ausgewählter Inhalte. Negativnachweise: präpariertes HTML/SVG, externe Bildreferenz, Formelpräfix und übergroßer Anhang; keine Skriptausführung, kein Netzbezug und keine Fremdverbunddaten im Ausgabeprodukt.`,
  },
  {
    key: 'R34-katalogwechsel-bewertungen',
    scopes: ['src/**', 'docs/**', 'README.md', 'upstream-manifest.json', 'scripts/**', 'schemas/**'],
    body:
      `Bei Änderungen an Katalogbindung, Delta, Bewertungsübernahme oder fachlicher Validierung erhalte das vollständige assessed-against-Paar nach Registry und den alten Bewertungsstand. Gleichheit benötigt den Vergleich der vertragsrelevanten Inhalte einschließlich Parameter. Gleiche ID oder alt-identifier ist allein unzureichend. Halte geänderte, entfallene, unauflösbare und mehrdeutige Zuordnungen samt eigener Dokumentation sichtbar prüfbedürftig. Wo ein Wechsel angeboten wird, zeige Auswirkungen vor der ausdrücklichen Bestätigung und schreibe atomar gegen den verglichenen Zielstand. Fachliche Wiederprüfung nach BSI 300-1 §5.5 ist regelmäßig und anlassbezogen. Wo unterstützt, erfasse Änderungen an Blaupause, Methodik und Verbund auch bei unverändertem Katalog, Beteiligung, Ergebnis und Folgearbeit. Blockierend sind stille Umbindung, Datenverlust oder fälschlich aktuelle Bestätigung. Prüfe gleiche IDs mit geändertem Wortlaut oder Parameter, entfallene Controls, Mehrdeutigkeit und konkurrierende Zielwechsel. Integrität bleibt R1/R26.`,
  },
  {
    key: 'R35-pruefung-risiko-kennzahlen',
    scopes: ['src/**', 'docs/**', 'README.md'],
    body:
      `Bei Änderung eines Badges, Statusrechners, Zählers oder Berichts trenne technische Prüfstufen, dokumentierte Umsetzung, geprüfte Erfüllung, Wirksamkeit und menschliche Entscheidung. Jede verdichtete Kennzahl macht im selben Blick Umfang, Zähler und gegebenenfalls Nenner oder Berechnungsregel, vorhandene Datenlücken und den maßgeblichen Bezugsstand erkennbar. Eine fehlende oder unlesbare Zählbasis sperrt die zugehörige Kennzahl. Kompakte Stationskarten nennen Einheit und Aussage und nutzen den sichtbaren Verbund-, Dokument- und Zeitkontext. Konkrete Statuslücken bleiben dort sichtbar. Zeitabhängige Fristkennzahlen zeigen ihren Berechnungszeitpunkt. Detailansicht oder Doku erläutert die Ableitung. Ein Bericht oder eine fachliche Quote führt Bezugsgrundlagen und Datenlücken selbst mit. Historische Trends brauchen vergleichbare historische Stände. Wo angeboten, unterscheide Auditbericht, Managementvorlage, validierten OSCAL-Export und Sicherung. Bericht bindet Zweck, Auswahl, Quellstände, Nachweise, Lücken und Folgearbeit. Die Managementvorlage verbindet institutionell definierte Indikatoren, Audit, Vorfälle, Risikobehandlung, Änderungen und frühere Entscheidungen mit der Leitungsbewertung. Berichtsfreigabe ist eine eigene Entscheidung nach R42. Ausgabegrenzen gelten nach R30/R33. Blockiere falsche Null-, Erfüllungs- oder Wirksamkeitsaussagen, Compliance-, Reifegrad- oder SoA-Zusagen ohne beschlossenen fachlichen Vertrag sowie Berichte, die fehlende Daten als bestätigte Aussage ausgeben. Prüfe einen leeren Nenner, ein unlesbares Resultat, Findings mit gleichem Control und unbekanntem Status sowie einen gezielt gewählten Berichtsstand.`,
  },
  {
    key: 'R36-bearbeitungskontext-loeschung',
    scopes: ['src/**', 'docs/PERSISTENCE.md'],
    body:
      `Bei Änderungen an Navigation, Mehrfachauswahl, Massenaktionen oder Löschung bleibt der Bearbeitungskontext eindeutig. Vor einer Massenänderung ist ihr tatsächlicher Umfang einschließlich ausgeblendeter ausgewählter Einträge erkennbar; ein Verbundwechsel überträgt weder Auswahl noch Eingabewerte auf fremde Dokumente. Noch ungespeicherte Änderungen bleiben bei Navigation erhalten oder werden ausdrücklich verworfen, niemals still verloren. Löschung folgt dem vollständigen Löschvertrag in docs/PERSISTENCE.md: betroffene Entwürfe, ein- und ausgehende Bindungen, Indizes, Caches, Suchindex und vorhandene Werkzeughistorie werden mitbereinigt; optionale Feldhistorie benötigt eine dokumentierte Aufbewahrungs- und Schwärzungsregel. Die App verspricht weder die Löschung bereits exportierter Dateien noch eine sichere physische Löschung von Datenträgerbytes. Ein Verlust, eine falsche Massenänderung oder eine appinterne Restkopie nach zugesagter Löschung ist blockierend. Negativnachweise: Auswahl unter geändertem Filter und nach Verbundwechsel; Sentinel-Suche nach Löschung über alle appinternen Ablagen bei erhaltenem Kontrolldokument. Tastaturbedienung und sichtbarer Fokus erreichen auch Auswahlumfang, Bestätigung und Verwerfen.`,
  },
  {
    key: 'R37-scope-prozess-schutzbedarf',
    scopes: ['src/**', 'docs/**', 'README.md', 'upstream-manifest.json', 'scripts/**', 'schemas/**'],
    body:
      `Aktiv bei Änderungen an Scope, Verbundzuordnung, Prozess, Assetbezug, Schutzbedarf oder deren Speicherung, Wiederherstellung und Weitergabe. Halte einen Anwendungsbereich mit mehreren Verbünden, den einzelnen Verbund und seinen Paketstand auseinander. Bewahre Identität und Zuordnung beim Restore nach docs/PERSISTENCE.md. Wenn fachlicher Kontext erfasst oder als vollständig bezeichnet wird, belege Abgrenzung, Quelle, Zuständigkeit, Kontext, Verpflichtungen, Interessierte, Leitlinie und Leitungsvorgaben gemäß der zugesicherten Teilfähigkeit. Benannte lokale externe Nachweise sind zulässig. Prozesskontext bindet fachliche ID, Eigentum, Zweck und Anwendungen oder begründeten Nullfall an component.uuid nach ADR-14. Erfasse C, I und A je Prozess mit Gründen. Eigene Kategorien brauchen nach Vertrag das passende belegte Mapping. Bewahre Altgesamtwert, Asset-Klassifikation, CIAA-Anforderungsrelevanz und NIST-Impact als eigenständige Aussagen. Nur drei gültige normale Werte ergeben keinen CIA-Hochauslöser. Ein verlässliches hoch bleibt bei anderer Lücke sichtbar. Wo die Assetanalyse übernommen wird, prüfe bei normal Anwendung→IT-System→Raum und bei hoch die wesentlichen Prozess-/Ressourcenabhängigkeiten. Erhalte ZOK- und Abdeckungsbefund für Paket und Risiko. ZOK-Eltern und Control-Deduplizierung begründen keine Schutzbedarfsvererbung. Leitungsfreigabe und scopeweite Reihenfolge sind eigene Gegenstände nach R42. Blockiere verlorene/fremde Zuordnung, erfundene CIA-Vollständigkeit oder unterdrückte belegte Risikoanlässe. Prüfe zwei Verbünde in einem Scope, einen Restore-Konflikt, einen Altwert sowie ein fehlendes oder konflikthaftes Ziel neben einem verlässlichen hoch.`,
  },
  {
    key: 'R38-anforderungspaket',
    scopes: ['src/**', 'docs/**', 'README.md', 'upstream-manifest.json', 'scripts/**', 'schemas/**'],
    body:
      `Aktiv bei Änderungen an Festlegung, Auflösung, Pflichtkern, Taxonomie, Blaupause, Paketexport und Paketstatus. Festlegung ist eine ausdrückliche Wahl eines Profile/Catalog im Verbund mit gespeicherter localId und vollständigem Inhaltsstand. Zeige fehlt, festgelegt, überholt und nicht auflösbar nach dem tatsächlich auflösbaren Stand. Neue Klasse-1-Pins verlangen einen registrierten Schlüssel und vollständige Herleitung. Historische nicht mehr registrierte Pins bleiben nach dem Backupvertrag erhalten und erscheinen als offener Quellstand. Festgelegt bezeichnet die Baseline. Ein methodisch vollständiges Paket nach §3.4 verlangt am gebundenen BSI-Stand alle Methodikanforderungen und alle übrigen Anforderungen ohne ZOK, die anwendbaren Controls der direkten und übergeordneten Asset-ZOK und die erforderlichen Ergänzungen aus Verpflichtungen, Interessierten, Abdeckung und Risiko. Dedupliziere dieselbe Anforderung derselben Quelle und bewahre Aufnahmegründe. Belege Blaupause, Version, Zuordnung und Anpassungen. Erhöhte KANN-Anforderungen sind optionale Behandlungsquellen. Ein generischer Filter oder Profilausschluss darf die Vollständigkeitsprüfung nicht ersetzen. Blockiere fremde oder überholte Baseline als aktuell sowie fehlende/ungeklärte Pflichtabdeckung bei zugesagter Vollständigkeit. Vergleiche erwartete und effektive Control-Menge mit Quellidentität und Aufnahmegrund nach Auflösung, Sicherung und Wiederherstellung. Prüfe Pflichtkern-Ausschluss und einen lesbaren generischen Entwurf.`,
  },
  {
    key: 'R39-parameter',
    scopes: ['src/**', 'docs/**', 'README.md', 'upstream-manifest.json', 'scripts/**', 'schemas/**'],
    body:
      `Aktiv bei Änderungen an Parametern, Auflösung, Bearbeitung, Darstellung oder Ausgabe. Erhalte Original und eingesetzte Arbeitsfassung mit Herkunft, Version und Geltungsbereich. Unterscheide bindende Blaupausenvorgabe, offene institutionelle Festlegung, Paketwert und SSP-Wert am jeweiligen Träger. Konflikte und fehlende Werte bleiben sichtbar. Eine automatische Priorität oder Freitextwahl braucht einen belegten Datenvertrag mit Quellstand. Blockiere eine als beschlossen oder wirksam ausgegebene unbelegte Auflösung, die stille Überschreibung einer bindenden Vorgabe und die Umdeutung in eine institutionsweite Vorgabe. Prüfe dieselbe Parameter-ID in zwei Quellen oder Kontexten, einen ungelösten Konflikt und eine erwartete lokale Konkretisierung beim Export.`,
  },
  {
    key: 'R40-zuordnungen',
    scopes: ['src/**', 'docs/**', 'README.md', 'upstream-manifest.json', 'scripts/**', 'schemas/**'],
    body:
      `Aktiv bei Änderungen an Mapping-Import, Mapping-Auflösung, Anzeige oder Übernahme aus Kompendium und anderen Referenzkatalogen. Zeige die veröffentlichte Zuordnungsquelle samt Stand, betrachtete Richtung, Beziehung und Zielidentität. Unterscheide kein Eintrag, explizites no-relationship und unauflösbares Ziel. Einseitig lesbare Zuordnungen sind mit vorhandenen Daten zulässig. Blockiere falsche Richtung, erfundenen fremden Wortlaut, heuristische Ersatzzuordnung und automatische Übernahme von Umsetzung, Risikoannahme, Gleichwertigkeit oder Wirksamkeit allein aus einer Zuordnung. Prüfe einen gerichteten Fall samt Gegenrichtung, eine Eintragslücke, eine explizite Lücke, kollidierende IDs und einen fehlenden Zielkatalog. R2/R20/R26 gelten für Herkunft und Auflösung.`,
  },
  {
    key: 'R41-risikoverfahren',
    scopes: ['src/**', 'docs/**', 'README.md', 'upstream-manifest.json'],
    body:
      `Aktiv bei Änderung von Risikoanlässen, institutionellem Rahmen, Bewertung, Behandlung, Überprüfung oder einer Zusage zu Anhang 3. Verwende das freigegebene Verfahren der Institution und ADR-15. Benannte externe Belege sind nach Trägervertrag möglich. Für jedes übernommene Kriterium benenne ID, Quelle/Stand, verantwortliche Rolle, Datenträger, Zustände und einen prüfbaren Grenzfall. Eine Vollständigkeitsaussage verlangt alle 35 IDs mit anwendbarkeits- und evidenzgerechtem Urteil. Nr. 1–10 (S. 36) betreffen einheitliche Verfahren für Identifikation/Bewertung und Behandlung jeweils verankert und dokumentiert, Rollen/Zuständigkeiten/Befugnisse, Identifikations-/Bewertungskriterien, Risikoappetit, darauf bezogene Akzeptanzkriterien, Leitungsautorisierung, Grundlage der Identifikation. Nr. 11–17 (S. 36–37) betreffen Untersuchungsobjekte, vorhandene/geplante Maßnahmen samt Stand in Identifikation und Bewertung, Prozess und wo erforderlich kritische Assets, betroffene CIA-Ziele, Register mit eindeutiger ID, Objekt, Beschreibung, CIA, Niveau und Eigentum sowie Priorität/Option/Maßnahmenbezug bei Behandlung, Risikoeigentum mit Prozessverantwortung als dokumentiertem Standard und zugeordnete elementare Gefährdungen bei dauerhaft offener SOLLTE. Nr. 18–22 (S. 37) betreffen Eintrittshäufigkeit mit Zeitraum, begründeter Schaden, daraus ermitteltes Niveau, Priorisierung, Akzeptanzabgleich. Auf S. 38 stehen Nr. 23 zur Behandlungsoption, Nr. 24 zur begründeten Risikoreduktion, Nr. 25 zur Zuordnung der Maßnahmen, Nr. 26 zur erneuten Bewertung und Behandlung bei verfehlten Akzeptanzkriterien, Nr. 27 zur Ausnahmegenehmigung der Institutionsleitung bei verfehlten Akzeptanzkriterien und ausbleibender weiterer Behandlung, Nr. 28 zur Befristung temporärer Akzeptanz, Nr. 29 zur Dokumentation akzeptierter Risiken, Nr. 30 zur Autorisierung des Restrisikos durch die Institutionsleitung und Nr. 31 zur Freigabe des Umsetzungsplans durch die Risikoeigentümer. Nr. 32–35 (S. 38–39) verlangen die explizite Betrachtung bei mindestens einem hohen Prozessziel, unzureichender relevanter Assetabdeckung oder dauerhafter SOLLTE-Lücke sowie Überprüfung mindestens jährlich und bei wesentlichen geplanten oder eingetretenen Änderungen. Kombiniere die Anlässe unabhängig, behandle reine temporäre SOLLTE separat und prüfe ihren Fälligkeitstermin. Fehlende/überholte Grundlagen ergeben offen. Die Nummern geben keine Workflow-Reihenfolge vor. Blockiere ausgelassene Kriterien bei Vollständigkeitszusage, erfundene Kriterien/Schwellen, unterdrückte Pflichtanlässe und fälschlich autorisierte Behandlung. Nutze Kriterienmatrix und K01–K35 gemäß GSPP-660 im Cross-Review. Prüfe je implementierter Teilfähigkeit die einschlägigen Zustandsübergänge, Zeitgrenzen und fehlenden Belege deterministisch.`,
  },
  {
    key: 'R42-entscheidungsbindung',
    scopes: ['src/**', 'docs/**', 'README.md'],
    body:
      `Aktiv bei Änderungen an Freigabe, Rücknahme, Prüfspur, Standvergleich, Rollen, Schreibgrenzen und deren Anzeige oder Transport. Binde ausdrückliche Entscheidung an Gegenstand, Stand, Zeit, Rolle/Partei und Grund nach jeweiligem Vertrag. Unterscheide Dokumentaktion und lokale Prüfspur, Prozess-CIA und scopeweite Reihenfolge, Risikorahmen, Ausnahme, Annahme, Restrisiko und konkrete Planfreigabe. Institutionsleitung entscheidet über ihre Gegenstände. Risikoeigentum autorisiert den konkreten Plan. Maßnahmenabschluss erzeugt keine Freigabe oder Risikoannahme. Aktueller Beleg verlangt auflösbare Beteiligte, aktuelle Grundlage und intakte Ereigniskette. Bewahre Rücknahme, Ablauf, Überholung und nicht auswertbare Historie. Ein neuer Stand belebt keinen alten Beleg. ADR-14 und process-cia/3 binden die dokumentierte Prozessprojektion. Eine reine Prioritätsänderung ändert die Prozessfreigabe nicht. Autoren-Dokumentversion und metadata.revisions folgen dem jeweiligen Writer-Vertrag in docs/PERSISTENCE.md. ADR-15 bindet die Mitgliedschaftssperre an vollständige Risikobetrachtung. Der ausschließlich temporäre Pfad hat seinen eigenen Termin- und Belegvertrag. Bewahre portabel vereinbarte Aktionen und lokale Backup-Träger getrennt. Lokale Hashes belegen Inhaltsbindung. Behaupte Signatur, Manipulationssicherheit, Identität, Vollmacht oder technische Vier-Augen-Kontrolle nur bei tatsächlich nachgewiesener Fähigkeit. Blockiere falsche, übertragene oder automatisch erzeugte Entscheidungen. Prüfe einen gleichen Stempel mit geändertem Bindungsinhalt, eine andere Rolle oder einen anderen Gegenstand sowie Ablauf und Rücknahme nach Export und Restore.`,
  },
  {
    key: 'R43-pruefung-nachweis-wirksamkeit',
    scopes: ['src/**', 'docs/**', 'README.md'],
    body:
      `Aktiv bei Änderungen an Auditprogramm, Prüfplan, Findings, Observations, Nachweisen, Maßnahmenbezug oder Evaluation. Halte AP-Plan und AR-Ergebnis getrennt. Soweit zugesichert, belege Programmbezug, Prüfziele/-kriterien, Umfang, Methode, Ressourcen, Team und dokumentierte Unparteilichkeit. Durchführungsbeleg bindet Stand, Gegenstand, verantwortliche Person oder Tool, Zeitpunkt, Beleg und Ergebnis. Der Prüfer kann fehlende, abgelaufene, unauflösbare und widersprüchliche Evidenz erkennen. Datei, Ressourcenhash und fachliche Eignung sind eigene Aussagen. Bei Änderung oder Löschung zeigt der Vorgang betroffene historische Bezüge vorab und folgt dem atomaren Evidenzvertrag und R33. Ursachenanalyse, Wiederauftreten, Korrektur und Evaluation führen, soweit unterstützt, zu den betroffenen Risiken, Anforderungen und Maßnahmen zurück. Wirksamkeit braucht Kriterium, Zeitpunkt, Prüfer und Ergebnis. Blockiere aus Planung, Anlage, Maßnahmenabschluss, Hash oder verlorener Referenz abgeleitete positive Prüf-/Wirksamkeitsaussage. Prüfe eine geplante Prüfung ohne Durchführung, einen abgelaufenen oder ersetzten Nachweis, eine negative Evaluation und einen weiterhin auflösbaren Altbezug.`,
  },
  {
    key: 'R44-aufgabenfuehrung',
    scopes: ['src/**', 'docs/**', 'README.md', 'index.html'],
    body:
      `Aktiv bei Änderung methodischer Einstiege, Fortschrittsanzeige, Navigation, Bezeichnungen oder Aufgabenprojektion. Führe mit verständlichen deutschen Aufgaben im gewählten Scope/Verbund. Wo die fünf Schritte angeboten werden, zeigen Aufgaben Gegenstand, Verantwortung, Quellstand, fehlenden Nachweis und direkten Bearbeitungsweg. Extern dokumentierte Nachweise, direkte Dokumentarbeit, parallele Arbeit und Rücksprünge bleiben nutzbar. Prozessreihenfolge ist eine dokumentierte Leitungsentscheidung. Bei empfohlenem Einstieg gilt die gewählte Priorität in der höchsten Schutzbedarfskategorie. Dokumentstationen bleiben mit ihrer Werkzeugbedeutung erkennbar. Blockiere falsche Abschluss- oder Fortschrittsanzeige, unzugängliche Korrekturwege, Kontextverlust und nicht abgenommene Zielbildabweichung. Prüfe im unabhängigen Cross-Review gegen DESIGN.md und das abgenommene Zielbild mit Tastatur, Mobilansicht, sichtbarem Fokus und Status unabhängig von Farbe. Prüfe Einstieg mit Bestand, Rücksprung und den Weg zur Behebung eines fehlenden Nachweises.`,
  },
  {
    key: 'R45-massnahmen-fristen',
    scopes: ['src/**', 'docs/**', 'README.md'],
    body:
      `Aktiv bei Änderungen an Planung, Priorität, Aufwand, Fortschritt, Fristlogik, Statusprojektion oder Berichtsaggregation von Maßnahmen. Wo angeboten, erhalte die Viele-zu-viele-Bezüge zwischen Maßnahmen, Anforderungen und Risiken, Verantwortungen, Prüf- und Umsetzungstermine, Ressourcen, Hindernisse und Abhängigkeiten. Erkläre Prioritätskriterien und die Empfehlung für Elternknoten. Autorisierung des Plans folgt R42. BSI-Aufwandsstufen sind ordinal. Ihre Verteilung ist aussagefähig. Eigene Stundenschätzungen tragen Einheit und Umfang. Fristlage folgt dem dokumentierten Stichtag, Offset und Grenzoperator. Erhalte fehlende/unlesbare Fristen und offene Maßnahmen. Ein bereits erreichter lesbarer Termin bedeutet „überschritten“, auch bei weiteren Lücken. „Noch nicht fällig“ setzt einen lesbaren künftigen Termin und lückenlos auswertbare Kandidaten voraus. In allen übrigen Fällen gilt „Fristlage unbekannt“. Response-Abschluss, Risikostatus, nachgewiesene Termineinhaltung und Wirksamkeit sind eigene Aussagen. Halte Folgeprüfung und Eskalation im eingeführten Arbeitsweg zugänglich. Blockiere unbelegte Aufwandssummen in Stunden, Erfolgs- oder Fristaussagen und verloren gegangene Zuordnungen. Prüfe mehrere Anforderungen pro Maßnahme, die Zeitgrenze mit Offset, einen unauflösbaren Fristkandidaten und eine abgeschlossene Response mit offenem Wirksamkeitsnachweis.`,
  },
];

/** Dokumente, die beim Review der genannten Pfade als Kontext gelten. @type {FileContext[]} */
export const fileContexts = [
  {
    path: 'docs/ARCHITECTURE.md',
    description: 'Schichten, Datenfluss von BSI-Upstream bis UI, Verzeichnisverantwortung',
    scopes: [],
  },
  {
    path: 'docs/OSCAL_VERSION_MATRIX.md',
    description: 'Verbindliche Root-Typ-mal-Version-Matrix, Schema-Pins, Migrationspolitik',
    scopes: [
      'src/domain/**',
      'src/adapters/**',
      'scripts/**',
    ],
  },
  {
    path: 'docs/OSCAL_VALIDATION.md',
    description: 'Validierungsvertrag: womit und wo geprüft wird',
    scopes: [
      'src/domain/**',
      'src/adapters/**',
      'scripts/**',
    ],
  },
  {
    path: 'docs/INTEGRITY.md',
    description: 'SHA-256-Verifikation, Provenance, Manifest v2, SLSA',
    scopes: [
      'src/domain/integrity.ts',
      'src/state/**',
      'scripts/**',
      '.github/workflows/**',
    ],
  },
  {
    path: 'docs/DOMAIN_MODELS.md',
    description: 'Rohe OSCAL-Typen gegen angereicherte Domänentypen',
    scopes: [
      'src/domain/**',
      'src/adapters/**',
      'src/features/**',
    ],
  },
  {
    path: 'docs/FILTERING.md',
    description: 'Filterlogik und URL-Parameter-Synchronisation',
    scopes: ['src/hooks/**', 'src/features/**'],
  },
  {
    path: 'docs/VOCABULARY.md',
    description: 'BSI-Vokabulare, Namespaces, Taxonomie-Abdeckung',
    scopes: [
      'src/domain/vocabulary*.ts',
      'src/features/vocabular*/**',
      'scripts/**',
    ],
  },
  {
    path: 'README.md',
    description: 'Projektzweck, Setup, Kommandos',
    scopes: [],
  },
  {
    path: 'docs/PERSISTENCE.md',
    description: 'Datenklassen, Verbundidentität, Transaktionen, Konflikte, Entwürfe, Backup, Migration und Löschung',
    scopes: ['src/**'],
  },
  {
    path: 'docs/PROJECT_PROPS.md',
    description: 'Projektsemantik, Namespace-Grenze, Werteräume, Träger und Katalogreferenzpaare',
    scopes: ['src/**'],
  },
  {
    path: 'docs/OSCAL_ROUND_TRIP.md',
    description: 'Verlustfreiheit, No-op-Identität, Ausgabeprüfung und Grenzen des Round-trip-Nachweises',
    scopes: ['src/**'],
  },
];
