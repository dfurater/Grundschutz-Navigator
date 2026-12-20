// =============================================================================
// Deterministischer Importgraph der Profile Resolution (GSPP-291 Commit B)
//
// Normalisiert Profil-zu-Profil- und Profil-zu-Katalog-Kanten zu einer
// festen Auswertungsreihenfolge und prüft fail-closed, bevor irgendeine
// Semantik läuft: Zyklusabbruch ohne Teilergebnis, fehlende Ziele,
// Root-Type-Mismatch und unzulässige OSCAL-Versionen im Graphen.
//
// Die Kanten kommen aus der vom Aufrufer abgeleiteten Profil-Lineage
// (`src/domain/catalogLineage.mjs`); aufgelöst wird ausschließlich gegen
// explizit bereitgestellte, verifizierte Dokumente — kein Netzwerk, kein
// Dateizugriff.
// =============================================================================

import type { TrustClass } from '@/domain/oscalDocumentContext';
import { createOscalDiagnostic, type OscalDiagnostic } from '@/domain/oscalDiagnostics';
import { isImpossibleCombination, resolveSchemaBinding, toPinnedOscalVersion } from '@/domain/oscalVersionMatrix';

export const PROFILE_RESOLUTION_STAGE = 'profile-resolution' as const;

export const PROFILE_RESOLUTION_VALIDATOR = Object.freeze({
  name: 'gspp-profile-resolution',
  version: '1',
});

/** Stabile, redigierte Codes des Importgraphen. */
export const PROFILE_RESOLUTION_DIAGNOSTIC_CODES = Object.freeze({
  /** Ein Profil importiert sich mittelbar oder unmittelbar selbst. */
  CYCLE: 'PROFILE_RESOLUTION_CYCLE',
  /** Eine Importkante zeigt auf kein bereitgestelltes Dokument. */
  TARGET_MISSING: 'PROFILE_RESOLUTION_TARGET_MISSING',
  /** Ziel-Dokument trägt weder `catalog` noch `profile` als Root-Key. */
  ROOT_TYPE_MISMATCH: 'PROFILE_RESOLUTION_ROOT_TYPE_MISMATCH',
  /** Ein Dokument des Graphen deklariert keine `oscal-version`. */
  VERSION_MISSING: 'PROFILE_RESOLUTION_VERSION_MISSING',
  /**
   * Ein Dokument trägt keine gepinnte Version oder eine andere Major-Version
   * als das steuernde Profil oder verletzt die Versionsgleichheit im Arbeitsbereich.
   */
  VERSION_MISMATCH: 'PROFILE_RESOLUTION_VERSION_MISMATCH',
} as const);

/** Eine normalisierte Importkante. */
export interface ProfileResolutionEdge {
  /** Exact import-object pointer; absent for legacy href-only callers. */
  readonly importPath?: string;
  readonly href: string;
  readonly artifactKey: string;
}

export interface ProfileResolutionPlanInput {
  /** Der Arbeitsbereich verlangt nach der Normalisierung exakt die Version des steuernden Profils. */
  readonly requireExactVersion?: boolean;
  /** Per-document trust enables the common version binding rules for workspace sources. */
  readonly trustClassesByArtifactKey?: ReadonlyMap<string, TrustClass>;
  /** Artefaktschlüssel des obersten, steuernden Profils. */
  readonly topProfileArtifactKey: string;
  /** Verifizierte Rohdokumente nach Artefaktschlüssel. */
  readonly documents: ReadonlyMap<string, unknown>;
  /** Normalisierte Importkanten je Artefaktschlüssel. */
  readonly edgesByArtifactKey: ReadonlyMap<string, readonly ProfileResolutionEdge[]>;
}

type ProfileResolutionRootType = 'catalog' | 'profile';

export type ProfileResolutionPlan =
  | {
    readonly ok: true;
    /** Der angeforderte steuernde Profilknoten, unabhängig von der Postorder. */
    readonly topProfileArtifactKey: string;
    /** Feste Postorder-Reihenfolge: jedes Ziel vor seinen Importeuren. */
    readonly order: readonly string[];
    readonly documents: ReadonlyMap<string, unknown>;
    /** Bei der Planaufnahme geprüftes Root-Modell je erreichbarem Artefakt. */
    readonly rootTypesByArtifactKey: ReadonlyMap<string, ProfileResolutionRootType>;
    /** Normalisierte Quelldeklaration für Diagnosen vor der Auflösung. */
    readonly declaredVersionsByArtifactKey: ReadonlyMap<string, string>;
    /**
     * Gepinnte Version je Artefakt: bei Katalogen die deklarierte, bei Profilen die
     * neueste aus eigener Deklaration und aufgelösten Importen
     * (NIST `req-meta-oscal-version`).
     */
    readonly oscalVersionsByArtifactKey: ReadonlyMap<string, string>;
    /** Version des aufgelösten steuernden Profils. */
    readonly oscalVersion: string;
  }
  | { readonly ok: false; readonly diagnostic: OscalDiagnostic };

function reject(code: string): { readonly ok: false; readonly diagnostic: OscalDiagnostic } {
  return {
    ok: false,
    diagnostic: createOscalDiagnostic({
      code,
      stage: PROFILE_RESOLUTION_STAGE,
      validator: PROFILE_RESOLUTION_VALIDATOR,
      path: '/',
    }),
  };
}

function rootEntry(document: unknown): [string, Record<string, unknown>] | null {
  if (document === null || typeof document !== 'object') return null;
  const keys = Reflect.ownKeys(document as object).filter((key) => key !== '$schema');
  if (keys.length !== 1) return null;
  const rootKey = keys[0]!;
  if (typeof rootKey !== 'string') return null;
  // Rein deskriptorbasierter Zugriff: Ein Root-Accessor wird nie ausgeführt
  // und führt fail-closed zur strukturellen Ablehnung (Greptile-Befund zu
  // bcde872).
  const descriptor = Object.getOwnPropertyDescriptor(document, rootKey);
  if (descriptor === undefined || !('value' in descriptor)) return null;
  const body: unknown = descriptor.value;
  if (body === null || typeof body !== 'object') return null;
  return [rootKey, body as Record<string, unknown>];
}

function declaredOscalVersion(document: unknown, trustClass?: TrustClass): string | null {
  const entry = rootEntry(document);
  if (entry === null) return null;
  const [rootType, body] = entry;
  // Auch hier nur Deskriptorzugriff — kein Feld eines Dokuments wird gelesen,
  // ohne seine Data-Property-Natur vorher festzustellen.
  const metadataDescriptor = Object.getOwnPropertyDescriptor(body, 'metadata');
  const metadata =
    metadataDescriptor !== undefined && 'value' in metadataDescriptor
      ? metadataDescriptor.value
      : undefined;
  if (metadata === null || typeof metadata !== 'object') return null;
  const versionDescriptor = Object.getOwnPropertyDescriptor(
    metadata as object,
    'oscal-version',
  );
  const version =
    versionDescriptor !== undefined && 'value' in versionDescriptor
      ? versionDescriptor.value
      : undefined;
  if (typeof version !== 'string' || version.length === 0) return null;
  if (trustClass === undefined) return version;
  const schemaDescriptor = Object.getOwnPropertyDescriptor(document as object, '$schema');
  if (schemaDescriptor !== undefined && !('value' in schemaDescriptor)) return null;
  const binding = resolveSchemaBinding({ rootType, oscalVersion: version,
    schemaDirective: schemaDescriptor?.value, acceptVersionPrefix: trustClass === 'class-2-local-user' });
  return binding.ok ? binding.pin.oscalVersion : null;
}

/**
 * Gepinnte Version einer Deklaration oder `null`. Ein führendes `v` zählt wie
 * beim Root-Dispatch lokaler Dokumente; Klasse-1-Artefakte mit Präfix scheitern
 * schon am Fetch.
 */
function pinnedVersion(declared: string): string | null {
  return toPinnedOscalVersion(declared, { acceptVersionPrefix: true });
}

function versionParts(version: string): readonly number[] {
  return version.split('.').map(Number);
}

/** Positiv, wenn `left` neuer ist als `right`; beide sind gepinnte Versionen. */
function compareVersions(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Neueste Version aus eigener Deklaration und abgeschlossenen Zielen. */
function newestVersion(
  versions: ReadonlyMap<string, string>,
  artifactKey: string,
  edges: readonly ProfileResolutionEdge[],
): string {
  let resolved = versions.get(artifactKey)!;
  for (const edge of edges) {
    const target = versions.get(edge.artifactKey)!;
    if (compareVersions(target, resolved) > 0) resolved = target;
  }
  return resolved;
}

/**
 * Prüft Root-Typ und Versionsbindung eines Dokuments des Graphen. Zulässig
 * ist eine gepinnte, für den Root-Typ mögliche Version derselben
 * Major-Version wie beim steuernden Profil
 * (NIST `req-meta-oscalversion-error`).
 */
function admitDocument(
  document: unknown,
  topVersion: string,
  trustClass?: TrustClass,
): { readonly ok: true; readonly rootType: ProfileResolutionRootType; readonly version: string } | { readonly ok: false; readonly diagnostic: OscalDiagnostic } {
  const root = rootEntry(document);
  if (root?.[0] !== 'catalog' && root?.[0] !== 'profile') {
    return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.ROOT_TYPE_MISMATCH);
  }
  const declared = declaredOscalVersion(document, trustClass);
  if (declared === null) return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.VERSION_MISSING);
  const version = pinnedVersion(declared);
  if (
    version === null ||
    isImpossibleCombination(root[0], version) ||
    versionParts(version)[0] !== versionParts(topVersion)[0]
  ) {
    return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.VERSION_MISMATCH);
  }
  return { ok: true, rootType: root[0], version };
}

/**
 * Baut den Auflösungsplan: Postorder-Walk über die normalisierten Kanten ab
 * dem steuernden Profil mit globaler Besuchsmenge (geteilte Ziele sind
 * zulässig und werden genau einmal geplant) und Zyklenerkennung über den
 * aktiven Pfad. Die Traversierung läuft auf einem expliziten Frame-Stack —
 * tiefe azyklische Ketten erschöpfen keinen Aufrufstapel (Greptile-Befund
 * zu 9da9883) — und bindet jedem Profil die neueste Version seines
 * Teilgraphen.
 */
export function buildProfileResolutionPlan(
  input: ProfileResolutionPlanInput,
): ProfileResolutionPlan {
  const { topProfileArtifactKey, documents, edgesByArtifactKey } = input;
  const emptyEdges: readonly ProfileResolutionEdge[] = [];

  const topDocument = documents.get(topProfileArtifactKey);
  if (topDocument === undefined) return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.TARGET_MISSING);
  const topRoot = rootEntry(topDocument);
  if (topRoot?.[0] !== 'profile') {
    return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.ROOT_TYPE_MISMATCH);
  }
  const declaredTopVersion = declaredOscalVersion(topDocument, input.trustClassesByArtifactKey?.get(topProfileArtifactKey));
  if (declaredTopVersion === null) {
    return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.VERSION_MISSING);
  }
  const topVersion = pinnedVersion(declaredTopVersion);
  if (topVersion === null || isImpossibleCombination('profile', topVersion)) {
    return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.VERSION_MISMATCH);
  }

  const order: string[] = [];
  const rootTypesByArtifactKey = new Map<string, ProfileResolutionRootType>([
    [topProfileArtifactKey, 'profile'],
  ]);
  const planned = new Set<string>();
  const versionsByArtifactKey = new Map<string, string>([[topProfileArtifactKey, topVersion]]);
  const declaredVersionsByArtifactKey = new Map(versionsByArtifactKey);
  const activePath = new Set<string>();
  const stack: { readonly artifactKey: string; readonly edges: readonly ProfileResolutionEdge[]; index: number }[] = [];

  /** Zielvorhandensein und Dokumentaufnahme je Kante. */
  const planEdge = (edge: ProfileResolutionEdge):
    | { readonly ok: true; readonly rootType: ProfileResolutionRootType; readonly version: string }
    | { readonly ok: false; readonly diagnostic: OscalDiagnostic } => {
    const document = documents.get(edge.artifactKey);
    if (document === undefined) {
      return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.TARGET_MISSING);
    }
    const admission = admitDocument(document, topVersion, input.trustClassesByArtifactKey?.get(edge.artifactKey));
    if (admission.ok && input.requireExactVersion && admission.version !== topVersion) {
      return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.VERSION_MISMATCH);
    }
    return admission;
  };

  activePath.add(topProfileArtifactKey);
  planned.add(topProfileArtifactKey);
  stack.push({
    artifactKey: topProfileArtifactKey,
    edges: edgesByArtifactKey.get(topProfileArtifactKey) ?? emptyEdges,
    index: 0,
  });

  while (stack.length > 0) {
    const frame = stack.at(-1)!;
    if (frame.index >= frame.edges.length) {
      // Postorder: Alle Ziele sind abgeschlossen und tragen ihre Version.
      versionsByArtifactKey.set(frame.artifactKey, newestVersion(versionsByArtifactKey, frame.artifactKey, frame.edges));
      activePath.delete(frame.artifactKey);
      order.push(frame.artifactKey);
      stack.pop();
      continue;
    }
    const edge = frame.edges[frame.index]!;
    frame.index += 1;

    if (activePath.has(edge.artifactKey)) {
      return reject(PROFILE_RESOLUTION_DIAGNOSTIC_CODES.CYCLE);
    }
    if (planned.has(edge.artifactKey)) continue;

    const admission = planEdge(edge);
    if (!admission.ok) return admission;

    activePath.add(edge.artifactKey);
    planned.add(edge.artifactKey);
    rootTypesByArtifactKey.set(edge.artifactKey, admission.rootType);
    declaredVersionsByArtifactKey.set(edge.artifactKey, admission.version);
    versionsByArtifactKey.set(edge.artifactKey, admission.version);

    const childEdges = edgesByArtifactKey.get(edge.artifactKey) ?? emptyEdges;
    stack.push({ artifactKey: edge.artifactKey, edges: childEdges, index: 0 });
  }

  return {
    ok: true,
    topProfileArtifactKey,
    order,
    documents,
    rootTypesByArtifactKey,
    declaredVersionsByArtifactKey,
    oscalVersionsByArtifactKey: versionsByArtifactKey,
    oscalVersion: versionsByArtifactKey.get(topProfileArtifactKey)!,
  };
}
