// =============================================================================
// Resolver-Orchestrator der Profile Resolution — GSPP-291 Commit B
//
// Führt die drei Phasen in festen Reihenfolge über die Profile des
// Auflösungsplans aus: Import (Selektion je Kante) → Merge (combine und
// Strukturierung flat/as-is/custom) → Modify (set-parameter, alters). Die
// Ausgabe ist ausschließlich ein Dokument mit Root-Key `catalog`, das
// vollständig über den kontrollierten Builder erschaffen wird; Rohobjekte
// fremder Herkunft gelangen nie in den Ergebnisgraphen.
//
// Ergebnisvertrag (ADR-2 §10, ADR-8):
// - Eigene Dokument-UUID als UUIDv5 aus dem festen Projektnamensraum und der
//   UUID des obersten, steuernden Profils — deterministisch, damit der
//   Doppel-Lauf byte-identisch bleibt.
// - Eigenes `last-modified` als dokumentierter Stempelzeitpunkt: Ein
//   Wanduhrwert würde die Byte-Identität brechen; die Entstehungsprovenienz
//   tragen stattdessen die beiden Provenienzträger
//   `prop[name='resolution-tool']` und `link[rel='source-profile']`.
//   `source-profile-uuid` wird an keiner Stelle gesetzt.
// - Vertrauensklasse des Ergebnisses ist unveränderlich
//   `class-2-local-user`, auch wenn alle Eingaben Klasse 1 waren.
//
// Projektentscheidungen dieses Moduls:
// - Eine fehlende Merge-Direktive bedeutet `as-is`. Belegt durch die vom BSI
//   veröffentlichten aufgelösten Kataloge, deren Gruppenhierarchie erhalten
//   ist; der Orakelvergleich gegen genau diese Artefakte prüft die Entscheidung.
// - `set-parameter`-Direktiven werden vor Anwendung auf die kebab-case-
//   Schlüssel der Modify-Schicht abgebildet (`depends-on`), denn die
//   Modify-Funktionen lesen Direktivenfelder bewusst deskriptorbasiert.
// - Die Emissionskopie läuft rekursiv; die Tiefe ist durch dieselbe
//   maximale Verschachtelungstiefe begrenzt, die der Entry-Scanner bereits
//   durchgesetzt hat — innerhalb dieser Grenze ist der Stack-Bedarf klein
//   (dieselbe Argumentation wie in der Merge-Phase).
// =============================================================================

import { isJsonContainer, type JsonObject } from '@/domain/jsonGuards';
import type { ProfileDocument } from '@/adapters/oscalProfileDocument';
import { createOscalDiagnostic, type OscalDiagnostic } from '@/domain/oscalDiagnostics';
import {
  PROFILE_RESOLUTION_STAGE,
  PROFILE_RESOLUTION_VALIDATOR,
  type ProfileResolutionEdge,
  type ProfileResolutionPlan,
} from './profileResolutionImportGraph';
import {
  createProfileResolutionBudget,
  PROFILE_RESOLUTION_WORK_UNITS,
  ProfileResolutionBudgetExceeded,
  type ProfileResolutionBudget,
  type ProfileResolutionBudgetUsage,
} from './profileResolutionBudget';
import type { TrustClass } from './oscalDocumentContext';
import {
  applyCombine,
  buildAsIsGroups,
  buildCustomGroups,
  buildFlatControls,
  type ControlInclusion,
} from './profileResolutionMerge';
import {
  applyAlteration,
  type AlterationDirective,
  applySetParametersToControl,
} from './profileResolutionModify';
import {
  indexCatalogControls,
  ownArrayDataElements,
  ownDataValue,
  resolveSelectionIds,
} from './profileResolutionSelection';
import type { ProfileSetParameter } from './profileModel';
import {
  createOscalDerivedGraph,
  type DerivedGraphValue,
  type DerivedJsonTree,
  type DerivedObjectHandle,
} from './oscalDerivedGraph';
import { processClass2OscalValue } from './oscalObjectPipeline';
import { walkOwnContainers } from './oscalObjectWalk';
import { localFragmentUuid } from './referenceResolution';
import {
  windowForElement,
  windowForKey,
  type PathWindow,
} from './oscalBackMatterBase64';
import {
  deriveUuidV5,
  PROFILE_RESOLUTION_NAMESPACE_UUID,
} from './uuidV5';

/** Stabile Codes der Engine-Ebene (über den Phasencodes). */
export const PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES = Object.freeze({
  /** Die Kategorie ist relativ zum expliziten Ziel nicht schemafähig platzierbar. */
  ADD_UNPLACEABLE: 'PROFILE_RESOLUTION_ADD_UNPLACEABLE',
  /** Merge fehlt oder trägt eine mehrdeutige Strukturdirektive. */
  MERGE_STRUCTURE_UNRESOLVED: 'PROFILE_RESOLUTION_MERGE_STRUCTURE_UNRESOLVED',
  /** combine.method außerhalb use-first/keep. */
  COMBINE_METHOD_INVALID: 'PROFILE_RESOLUTION_COMBINE_METHOD_INVALID',
  /** Ein Import lässt sich keiner Plan-Kante zuordnen. */
  IMPORT_UNMAPPED: 'PROFILE_RESOLUTION_IMPORT_UNMAPPED',
  /** Das steuernde Profil trägt keine verwertbare Dokument-UUID. */
  TOP_PROFILE_UUID_MISSING: 'PROFILE_RESOLUTION_TOP_PROFILE_UUID_MISSING',
  /** Ein aufzulösendes Zwischenprofil trägt keine verwertbare Dokument-UUID. */
  PROFILE_UUID_MISSING: 'PROFILE_RESOLUTION_PROFILE_UUID_MISSING',
  /** Unerwartete interne Ausnahme — redigiert, ohne Rohtext oder Stapel. */
  INTERNAL_ERROR: 'PROFILE_RESOLUTION_INTERNAL_ERROR',
  /** Das steuernde Profil wurde nicht als Profilprojektion bereitgestellt. */
  TOP_PROFILE_UNRESOLVED: 'PROFILE_RESOLUTION_TOP_PROFILE_UNRESOLVED',
  /** Ein importiertes Profilziel war bei der Auswertung noch nicht aufgelöst. */
  IMPORT_PROFILE_UNRESOLVED: 'PROFILE_RESOLUTION_IMPORT_PROFILE_UNRESOLVED',
} as const);

/**
 * Stempelzeitpunkt des Ergebnisdokuments. Bewusst konstant: Jeder echte
 * Uhrwert wäre nicht reproduzierbar, und Determinismus ist keine Verifikation
 * — die Herkunft tragen die Provenienzträger, nicht das Datum.
 */
const PROFILE_RESOLUTION_TIMESTAMP = '1970-01-01T00:00:00.000Z';

/** Trusted caller-owned state for one graph invocation; never sourced from OSCAL input. */
export interface ProfileResolutionExecution {
  readonly resolvedCatalogs: Map<string, { readonly tree: DerivedJsonTree; readonly usage: ProfileResolutionBudgetUsage }>;
}

export interface ProfileResolutionRequest {
  readonly execution?: ProfileResolutionExecution;
  readonly plan: ProfileResolutionPlan;
  readonly edgesByArtifactKey: ReadonlyMap<string, readonly ProfileResolutionEdge[]>;
  /** Geparste Profilprojektionen nach Artefaktschlüssel (nur Profilwurzeln). */
  readonly profileViews: ReadonlyMap<string, ProfileDocument>;
}

export interface ResolvedCatalogOutput {
  /** Registriertes Wurzelhandle des Builder-Graphen (Dokument mit Root `catalog`). */
  readonly tree: DerivedJsonTree;
  /**
   * Vertrauensklasse des ERGEBNISSES. Unveränderlich `class-2-local-user`,
   * auch wenn jede Eingabe Klasse 1 war — ein lokal abgeleitetes Dokument ist
   * nach ADR-8 nie verifiziert-öffentlich.
   */
  readonly trustClass: 'class-2-local-user';
  /**
   * Vertrauensklasse des STEUERNDEN Profils, ausdrücklich getrennt von der
   * des Ergebnisses. Sie steuert keinen Grenzwert — das Budget läuft in jedem
   * Lauf identisch —, sondern sagt, WAS das Budget in diesem Lauf ist: bei
   * Klasse 1 ein Reliability-Hardstop, bei `class-2-local-user` die
   * Sicherheitskontrolle gegen ein unvertrauenswürdiges Steuerdokument.
   */
  readonly controllingTrustClass: TrustClass;
  readonly oscalVersion: string;
  /** Die vier Budgetzähler des Laufs, für Korpuslauf und Tests. */
  readonly budgetUsage: ProfileResolutionBudgetUsage;
  readonly topProfileArtifactKey: string;
}

export type ProfileResolutionOutcome =
  | { readonly ok: true; readonly output: ResolvedCatalogOutput }
  | { readonly ok: false; readonly diagnostic: OscalDiagnostic };

interface SelectionRecord {
  readonly artifactKey: string;
  readonly ids: ReadonlySet<string>;
  readonly sourceDocument: unknown;
}

function reject(
  code: string,
  path: string,
  artifact?: { readonly key: string; readonly rootType: 'catalog' | 'profile'; readonly oscalVersion: string },
): { readonly ok: false; readonly diagnostic: OscalDiagnostic } {
  return {
    ok: false,
    diagnostic: createOscalDiagnostic({
      code,
      stage: PROFILE_RESOLUTION_STAGE,
      validator: PROFILE_RESOLUTION_VALIDATOR,
      path,
      artifact,
    }),
  };
}

/** Ergänzt den geschlossenen Plan-Kontext, ohne die Pipelinestufe umzudeuten. */
function withResolvedCatalogArtifact(
  diagnostic: OscalDiagnostic,
  artifactKey: string,
  oscalVersion: string
): OscalDiagnostic {
  return createOscalDiagnostic({
    code: diagnostic.code,
    stage: diagnostic.stage,
    validator: diagnostic.validator,
    path: diagnostic.path,
    artifact: { key: artifactKey, rootType: 'catalog', oscalVersion },
    params: diagnostic.params,
  });
}

/** Ordnet eine durchgereichte Phasendiagnose ihrem Profilpfad zu. */
function withCurrentProfileArtifact(
  diagnostic: OscalDiagnostic,
  input: SingleProfileInput
): OscalDiagnostic {
  return createOscalDiagnostic({
    code: diagnostic.code,
    stage: diagnostic.stage,
    validator: diagnostic.validator,
    path: diagnostic.path,
    artifact: currentProfileArtifact(input),
    params: diagnostic.params,
  });
}

/** Einzelner plain-object-Körper eines Dokuments (Root-Key-Eintrag). */
function readRootBody(document: unknown): JsonObject {
  if (!isJsonContainer(document) || Array.isArray(document)) return {};
  const keys = Reflect.ownKeys(document).filter(
    (key): key is string =>
      typeof key === 'string' &&
      isJsonContainer(ownDataValue(document, key)) &&
      !Array.isArray(ownDataValue(document, key)),
  );
  if (keys.length !== 1) return {};
  return ownDataValue(document, keys[0]!) as JsonObject;
}

/**
 * Extrahiert die Raw-Gruppen aus `merge/custom/groups` des Quelldokuments —
 * rein deskriptorbasiert, damit die exakte Kopie unbekannte Mitglieder
 * erhält, die die getypte Projektion nicht kennt.
 */
function readRawCustomGroups(source: unknown, budget: ProfileResolutionBudget): readonly JsonObject[] {
  const body = readRootBody(source);
  const merge = ownDataValue(body, 'merge');
  if (!isJsonContainer(merge)) return [];
  const custom = ownDataValue(merge, 'custom');
  if (!isJsonContainer(custom)) return [];
  const groups = ownDataValue(custom, 'groups');
  if (!Array.isArray(groups)) return [];
  return ownArrayDataElements(groups, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE).filter((group): group is JsonObject =>
    isJsonContainer(group),
  );
}

/**
 * Bildet die kebab-case-Direktivenform ab, die die Modify-Schicht
 * deskriptorbasiert liest; ohne diese Abbildung würde `dependsOn` still
 * fallen (die getypte Projektion trägt camelCase).
 */
function toSetParameterDirective(parameter: ProfileSetParameter): ProfileSetParameter {
  const directive: Record<string, unknown> = {
    paramId: parameter.paramId,
  };
  if (parameter.class !== undefined) directive['class'] = parameter.class;
  if (parameter.dependsOn !== undefined) directive['depends-on'] = parameter.dependsOn;
  if (parameter.label !== undefined) directive['label'] = parameter.label;
  if (parameter.usage !== undefined) directive['usage'] = parameter.usage;
  if (parameter.values !== undefined) directive['values'] = parameter.values;
  // Sammelfelder nur bei echtem Inhalt: Die Projektion trägt stets Arrays
  // (leer statt abwesend); eine leere Anreicherung würde dem Ziel sonst
  // Phantom-Mitglieder injizieren.
  if (parameter.props.length > 0) directive['props'] = parameter.props;
  if (parameter.links.length > 0) directive['links'] = parameter.links;
  return directive as unknown as ProfileSetParameter;
}

function optionalString(node: JsonObject, key: string): string | undefined {
  const value = ownDataValue(node, key);
  return typeof value === 'string' ? value : undefined;
}

/** Paare aus Raw-Schlüssel (kebab-case) und Direktivenschlüssel. */
type MemberPair = readonly [rawKey: string, directiveKey: string];

const ALTERATION_STRING_MEMBERS: readonly MemberPair[] = [
  ['position', 'position'],
  ['by-id', 'byId'],
  ['title', 'title'],
] as const;

const ALTERATION_LIST_MEMBERS: readonly MemberPair[] = [
  ['params', 'params'],
  ['props', 'props'],
  ['links', 'links'],
  ['parts', 'parts'],
] as const;

const REMOVAL_STRING_MEMBERS: readonly MemberPair[] = [
  ['by-name', 'byName'],
  ['by-class', 'byClass'],
  ['by-id', 'byId'],
  ['by-item-name', 'byItemName'],
  ['by-ns', 'byNs'],
] as const;

/**
 * Projiziert die tabellierten Mitglieder eines Rohknotens in ein neues
 * Direktivenobjekt — nur vorhandene Werte, keine Phantom-Mitglieder.
 */
function projectMembers(
  source: JsonObject,
  stringPairs: readonly MemberPair[],
  listPairs: readonly MemberPair[],
  budget: ProfileResolutionBudget,
): Record<string, unknown> {
  const projected: Record<string, unknown> = {};
  for (const [rawKey, directiveKey] of stringPairs) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const value = ownDataValue(source, rawKey);
    if (typeof value === 'string') projected[directiveKey] = value;
  }
  for (const [rawKey, directiveKey] of listPairs) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const value = ownDataValue(source, rawKey);
    if (Array.isArray(value)) projected[directiveKey] = value;
  }
  return projected;
}

function arrayEntriesOf(node: JsonObject, key: string, budget: ProfileResolutionBudget): unknown[] {
  const value = ownDataValue(node, key);
  if (!Array.isArray(value)) return [];
  return ownArrayDataElements(value, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
}

function objectEntriesOf(node: JsonObject, key: string, budget: ProfileResolutionBudget): JsonObject[] {
  return arrayEntriesOf(node, key, budget).filter((entry): entry is JsonObject => isJsonContainer(entry));
}

/**
 * Bildet einen Raw-`alter`-Knoten auf die Loose-Direktivenform der
 * Modify-Schicht ab (`by-id` → `byId` usw.). Bewusst aus dem QUELLDOKUMENT
 * und nicht aus der Projektion: Die verlustfreie Projektion ergänzt leere
 * Sammelfelder, die als Phantom-Mitglieder im Ergebnisdokument enden
 * würden.
 */
type LocatedAlterationDirective = AlterationDirective & {
  readonly path: string;
  readonly additionIndices: readonly number[];
};

function toAlterationDirective(alterNode: JsonObject, path: string, budget: ProfileResolutionBudget): LocatedAlterationDirective {
  const controlId = optionalString(alterNode, 'control-id');
  const adds: NonNullable<AlterationDirective['adds']>[number][] = [];
  const additionIndices: number[] = [];
  for (const [index, entry] of arrayEntriesOf(alterNode, 'adds', budget).entries()) {
    if (!isJsonContainer(entry)) continue;
    additionIndices.push(index);
    adds.push(projectMembers(entry, ALTERATION_STRING_MEMBERS, ALTERATION_LIST_MEMBERS, budget));
  }
  return {
    path,
    additionIndices,
    ...(controlId !== undefined && { controlId }),
    adds,
    // Das Schema kennt ausschließlich `removes` (Plural); ein Singular-Key
    // existiert nicht — Stille hier würde Remove-Anweisungen verlieren
    // (Orakelbefund WLAN: alter verschiebt ASST.2.2_gdn per removes+adds).
    removes: objectEntriesOf(alterNode, 'removes', budget).map(
      (entry) => projectMembers(entry, REMOVAL_STRING_MEMBERS, [], budget) as NonNullable<AlterationDirective['removes']>[number],
    ),
  };
}

/**
 * Liest die Raw-`alter`-Knoten aus dem Quelldokument in Quellreihenfolge.
 */
function readRawAlters(source: unknown, budget: ProfileResolutionBudget): readonly unknown[] {
  const body = readRootBody(source);
  const modify = ownDataValue(body, 'modify');
  if (!isJsonContainer(modify)) return [];
  return arrayEntriesOf(modify, 'alters', budget);
}

type ControlTransformResult =
  | { readonly ok: true; readonly value: JsonObject }
  | { readonly ok: false; readonly diagnostic: OscalDiagnostic };
type ControlTransform = (control: JsonObject) => ControlTransformResult;

function identity(control: JsonObject): ControlTransformResult {
  return { ok: true, value: control };
}

/**
 * Flache Kopie über Data-Property-Deskriptoren mit Ausschlussliste —
 * Accessor-Slots erscheinen als abwesend, Schlüsselordnung bleibt erhalten.
 */
function copyOwnDataMembersSkipping(node: JsonObject, skipKeys: readonly string[], budget: ProfileResolutionBudget): JsonObject {
  const skip = new Set(skipKeys);
  const copy: JsonObject = {};
  for (const key of Reflect.ownKeys(node)) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    if (typeof key === 'string' && !skip.has(key)) {
      const value = ownDataValue(node, key);
      if (value !== undefined) copy[key] = value;
    }
  }
  return copy;
}

/** Budgetierte Control-Liste; der erste Fehler beendet die Transformation. */
function applyTransformToControls(
  controls: readonly unknown[],
  transform: ControlTransform,
  budget: ProfileResolutionBudget,
): { readonly ok: true; readonly value: readonly unknown[] } | { readonly ok: false; readonly diagnostic: OscalDiagnostic } {
  budget.admitWorkingNode();
  const updated: unknown[] = [];
  for (const child of ownArrayDataElements(controls, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE)) {
    if (!isJsonContainer(child)) {
      updated.push(child);
      continue;
    }
    const result = transform(child);
    if (!result.ok) return result;
    updated.push(result.value);
  }
  return { ok: true, value: updated };
}

function createControlTransform(
  setParameters: readonly ProfileSetParameter[],
  altersByControlId: ReadonlyMap<string, readonly LocatedAlterationDirective[]>,
  budget: ProfileResolutionBudget,
): ControlTransform {
  if (setParameters.length === 0 && altersByControlId.size === 0) return identity;

  const controlIdOf = (control: JsonObject): string | null => {
    const id = ownDataValue(control, 'id');
    return typeof id === 'string' ? id : null;
  };

  const applyShallow = (control: JsonObject): ControlTransformResult => {
    let transformed = applySetParametersToControl(control, setParameters, budget);
    const id = controlIdOf(transformed);
    if (id === null) return { ok: true, value: transformed };
    // Die Suche des `alter`-Zielcontrols — die eigene Kategorie des
    // geschlossenen Satzes. Sie fällt je betrachteter Control an, auch wenn
    // keine Alteration auf sie zeigt, und sie gehört unter `/profile/modify`:
    // Vorher lief beides unter `import-edge` und hätte einen Abbruch der
    // Modify-Phase als Importproblem ausgewiesen.
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.ALTER_TARGET_LOOKUP);
    const alterations = altersByControlId.get(id);
    if (alterations === undefined) return { ok: true, value: transformed };
    for (const alteration of alterations) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.ALTER_TARGET_LOOKUP);
      const result = applyAlteration(transformed, alteration, budget);
      if (!result.ok) return reject(
        PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.ADD_UNPLACEABLE,
        `${alteration.path}/adds/${alteration.additionIndices[result.additionIndex]}`,
      );
      transformed = result.value;
    }
    return { ok: true, value: transformed };
  };

  // Modify wirkt auf die ganze Control-Hierarchie: verschachtelte
  // Subcontrols werden mit derselben Transformation behandelt. Die
  // Rekursionstiefe ist durch die Entry-Scanner-Grenze gedeckt.
  const applyDeep = (control: JsonObject): ControlTransformResult => {
    const result = applyShallow(control);
    if (!result.ok) return result;
    const transformed = result.value;
    const children = ownDataValue(transformed, 'controls');
    if (Array.isArray(children)) {
      const result = applyTransformToControls(children, applyDeep, budget);
      if (!result.ok) return result;
      transformed['controls'] = result.value;
    }
    return { ok: true, value: transformed };
  };
  return applyDeep;
}

/**
 * Wendet den Transform auf alle Controls einer Gruppenliste an. Die Gruppen-
 * Container sind frische Erzeugnisse der Merge-Phase und dürfen deshalb
 * in-place umgeschrieben werden — die Eingabedokumente bleiben unangetastet.
 * Der Stack trägt die Verschachtelungstiefe (keine Rekursion).
 */
function applyTransformToGroups(groups: readonly JsonObject[], transform: ControlTransform, budget: ProfileResolutionBudget): OscalDiagnostic | undefined {
  const stack: JsonObject[] = [...groups];
  while (stack.length > 0) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const group = stack.pop()!;
    const controls = ownDataValue(group, 'controls');
    if (Array.isArray(controls)) {
      const result = applyTransformToControls(controls, transform, budget);
      if (!result.ok) return result.diagnostic;
      group['controls'] = result.value;
    }
    const nested = ownDataValue(group, 'groups');
    if (Array.isArray(nested)) {
      for (const child of ownArrayDataElements(nested, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE)) {
        budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
        if (isJsonContainer(child)) stack.push(child);
      }
    }
  }
}

/**
 * Absolute Tiefen des Ausgabedokuments, gezählt wie `walkObjectGraph` in
 * `oscalObjectGraph.ts`: Die Dokumentwurzel ist Tiefe 1, der `catalog`-Körper
 * Tiefe 2, seine Mitglieder Tiefe 3.
 *
 * Diese Konstanten ersetzen die frühere RELATIVE Zählung, die `groups`,
 * `controls` und `back-matter` mit `depth = 0` emittierte. Sie lag zwei
 * Ebenen unter der Wahrheit, und das laufende Budget hätte den fertigen
 * Graphen damit unterschätzt — genau die Richtung, die ADR-8 ausschließt.
 */
const OUTPUT_ROOT_DEPTH = 1;
const OUTPUT_BODY_DEPTH = 2;
const OUTPUT_BODY_MEMBER_DEPTH = 3;

/**
 * Bucht eine `back-matter`-base64-Nutzlast, sobald das Pfadfenster sie
 * ausweist. Die Nutzlast wird NIE dekodiert; gezählt wird arithmetisch aus der
 * kodierten Länge, exakt wie in der Postcondition.
 */
function accountBase64Payload(
  member: unknown,
  memberWindow: PathWindow | 'base64-payload',
  budget: ProfileResolutionBudget,
): void {
  if (memberWindow !== 'base64-payload' || !isJsonContainer(member)) return;
  const encoded = ownDataValue(member, 'value');
  if (typeof encoded === 'string') budget.admitBase64(encoded);
}

/**
 * Emissionskopie eines geprüften Werts in den Builder-Graphen. Liest nur
 * über Data-Property-Deskriptoren (Accessor-Slots erscheinen als abwesend),
 * erhält Schlüsselordnung und Arrayindizes und nimmt keine fremden Container
 * an.
 *
 * Jeder Knoten wird VOR seiner Allokation beim Budget angemeldet: Reicht das
 * Ausgabebudget nicht, entsteht der Knoten `limit + 1` gar nicht erst. Das
 * Pfadfenster trägt dieselbe Adjazenz `back-matter → resources → <Index> →
 * base64` wie die Postcondition, damit die kumulative dekodierte base64-Größe
 * mit derselben Arithmetik und ohne zweite Fassung zählt.
 */
function emitValue(
  graph: ReturnType<typeof createOscalDerivedGraph>,
  value: unknown,
  depth: number,
  budget: ProfileResolutionBudget,
  window: PathWindow = 'none',
): DerivedGraphValue {
  budget.admitNode(depth);
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value !== 'object') {
    throw new TypeError('Emissionswert ist kein unterstützter JSON-Wert');
  }

  if (Array.isArray(value)) {
    const handle = graph.array();
    const elementWindow = windowForElement(window);
    for (const element of ownArrayDataElements(value, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE)) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
      graph.pushArrayItem(handle, emitValue(graph, element, depth + 1, budget, elementWindow));
    }
    return handle;
  }

  const handle = graph.object();
  for (const key of Reflect.ownKeys(value)) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    if (typeof key !== 'string') continue;
    const member = ownDataValue(value, key);
    if (member === undefined) continue;
    const memberWindow = windowForKey(window, key);
    accountBase64Payload(member, memberWindow, budget);
    graph.setObjectMember(
      handle,
      key,
      emitValue(graph, member, depth + 1, budget, memberWindow === 'base64-payload' ? 'none' : memberWindow),
    );
  }
  return handle;
}

interface SingleProfileInput {
  readonly artifactKey: string;
  readonly document: ProfileDocument;
  readonly plan: Extract<ProfileResolutionPlan, { ok: true }>;
  readonly edgesByArtifactKey: ReadonlyMap<string, readonly ProfileResolutionEdge[]>;
  readonly resolvedByArtifact: ReadonlyMap<string, unknown>;
}

/** Kontext des gerade ausgewerteten Profils: Die Projektion beweist den Root-Typ. */
function currentProfileArtifact(input: SingleProfileInput): {
  readonly key: string;
  readonly rootType: 'profile';
  readonly oscalVersion: string;
} {
  return {
    key: input.artifactKey,
    rootType: 'profile',
    oscalVersion: input.plan.declaredVersionsByArtifactKey.get(input.artifactKey)!,
  };
}

/** Übernimmt Kontext nur aus der geschlossenen, bereits geprüften Plan-Map. */
function plannedArtifact(
  plan: Extract<ProfileResolutionPlan, { ok: true }>,
  artifactKey: string
): { readonly key: string; readonly rootType: 'catalog' | 'profile'; readonly oscalVersion: string } | undefined {
  const rootType = plan.rootTypesByArtifactKey.get(artifactKey);
  if (rootType === undefined) return undefined;
  return { key: artifactKey, rootType, oscalVersion: plan.declaredVersionsByArtifactKey.get(artifactKey)! };
}

type PhaseOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly diagnostic: OscalDiagnostic };

function selectedControlNodes(
  index: ReturnType<typeof indexCatalogControls>,
  ids: ReadonlySet<string>,
  budget: ProfileResolutionBudget,
): JsonObject[] {
  // Trägt die selektierten Quellknoten als Inklusion weiter.
  budget.admitWorkingNode();
  const controls: JsonObject[] = [];
  for (const id of ids) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const node = index.byId.get(id);
    if (node !== undefined) controls.push(node);
  }
  return controls;
}

/** Phase 1 — Selektion je Import gegen sein Quelldokument. */
/**
 * Kantenindex EINMAL je Profil, nicht je Import.
 *
 * Ein lineares `find` über die Kantenliste kostete bei N Importen auf N
 * Kanten N² Vergleiche, und zwar unbudgetiert — dieselbe Bauart wie die
 * quadratische ID-Suche, die dieses Issue bereits einmal beseitigt hat. Der
 * Aufbau kostet eine Arbeitseinheit je Kante und ist damit gedeckt.
 */
function indexImportEdges(
  input: SingleProfileInput,
  budget: ProfileResolutionBudget,
): { readonly byHref: ReadonlyMap<string, ProfileResolutionEdge>; readonly byImportPath: ReadonlyMap<string, ProfileResolutionEdge> } {
  const byImportPath = new Map<string, ProfileResolutionEdge>();
  const byHref = new Map<string, ProfileResolutionEdge>();
  for (const candidate of input.edgesByArtifactKey.get(input.artifactKey) ?? []) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    if (candidate.importPath !== undefined) {
      if (!byImportPath.has(candidate.importPath)) byImportPath.set(candidate.importPath, candidate);
    } else if (!byHref.has(candidate.href)) {
      byHref.set(candidate.href, candidate);
    }
  }
  return { byHref, byImportPath };
}

function collectPhaseOne(
  input: SingleProfileInput,
  budget: ProfileResolutionBudget,
): PhaseOutcome<{ records: SelectionRecord[]; inclusions: ControlInclusion[]; consumedResourceUuids: Set<string> }> {
  const records: SelectionRecord[] = [];
  const inclusions: ControlInclusion[] = [];
  const consumedResourceUuids = new Set<string>();

  const edgeIndex = indexImportEdges(input, budget);

  for (const profileImport of input.document.view.imports) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const href = profileImport.href;
    if (href === undefined) {
      return reject(
        PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.IMPORT_UNMAPPED,
        profileImport.path,
        currentProfileArtifact(input)
      );
    }
    const edge = edgeIndex.byImportPath.get(profileImport.path) ?? edgeIndex.byHref.get(href);
    if (edge === undefined) {
      return reject(
        PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.IMPORT_UNMAPPED,
        profileImport.path,
        currentProfileArtifact(input)
      );
    }

    const resolvedSource = input.resolvedByArtifact.get(edge.artifactKey);
    const plannedSource = input.plan.documents.get(edge.artifactKey);
    if (
      resolvedSource === undefined &&
      input.plan.rootTypesByArtifactKey.get(edge.artifactKey) === 'profile'
    ) {
      return reject(
        PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.IMPORT_PROFILE_UNRESOLVED,
        profileImport.path,
        currentProfileArtifact(input)
      );
    }
    const sourceDocument = resolvedSource ?? plannedSource;
    if (sourceDocument === undefined) {
      return reject(
        PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.IMPORT_UNMAPPED,
        profileImport.path,
        currentProfileArtifact(input)
      );
    }

    const index = indexCatalogControls(sourceDocument, budget);
    const outcome = resolveSelectionIds(index, {
      selection: profileImport.selection,
      excludeControls: profileImport.excludeControls,
    }, budget);
    if (!outcome.ok) {
      return {
        ok: false,
        diagnostic: withCurrentProfileArtifact(outcome.diagnostic, input),
      };
    }

    const controls = selectedControlNodes(index, outcome.ids, budget);
    records.push({ artifactKey: edge.artifactKey, ids: outcome.ids, sourceDocument });
    // Die Formentscheidung über ein `href` fällt in `referenceResolution.ts`,
    // nicht hier (Greptile-Befund zu 88a568e).
    const consumedUuid = localFragmentUuid(href);
    if (consumedUuid !== null) consumedResourceUuids.add(consumedUuid);
    inclusions.push({ documentKey: edge.artifactKey, controls });
  }
  return { ok: true, value: { records, inclusions, consumedResourceUuids } };
}

/** Führt die as-is-Filterung je Quelldokument in Importreihenfolge zusammen. */
function collectAsIsOutput(records: readonly SelectionRecord[], budget: ProfileResolutionBudget): {
  groups: JsonObject[];
  controls: JsonObject[];
} {
  // Beide Listen tragen die as-is-Ausgabe bis zur Emission.
  budget.admitWorkingNode();
  const groups: JsonObject[] = [];
  budget.admitWorkingNode();
  const controls: JsonObject[] = [];
  const append = (candidates: readonly unknown[], target: JsonObject[]): void => {
    for (const candidate of candidates) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
      if (isJsonContainer(candidate)) target.push(candidate);
    }
  };
  for (const record of records) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const filtered = buildAsIsGroups(readRootBody(record.sourceDocument), record.ids, budget);
    const filteredGroups = ownDataValue(filtered, 'groups');
    const filteredControls = ownDataValue(filtered, 'controls');
    if (Array.isArray(filteredGroups)) append(filteredGroups, groups);
    if (Array.isArray(filteredControls)) append(filteredControls, controls);
  }
  return { groups, controls };
}

/** Phase 2 — combine-Richtung und Strukturdirektive. */
function buildStructuredOutput(
  input: SingleProfileInput,
  records: readonly SelectionRecord[],
  inclusions: readonly ControlInclusion[],
  budget: ProfileResolutionBudget,
): PhaseOutcome<{ groups: JsonObject[]; controls: JsonObject[] }> {
  const merge = input.document.view.merge;
  const declaredMethod = merge?.combine?.method ?? 'use-first';
  if (declaredMethod !== 'use-first' && declaredMethod !== 'keep') {
    return reject(
      PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.COMBINE_METHOD_INVALID,
      merge?.path ?? '/',
      currentProfileArtifact(input)
    );
  }
  const combined = applyCombine(inclusions, declaredMethod, budget);

  // Fehlende Merge-Direktive bedeutet as-is (Projektentscheidung, siehe
  // Modulkopf).
  if (merge === null) {
    return { ok: true, value: collectAsIsOutput(records, budget) };
  }

  switch (merge.structure.kind) {
    case 'flat': {
      // Die flache Control-Liste und die leere Gruppenliste daneben.
      const { controls } = buildFlatControls(combined, budget);
      budget.admitWorkingNode();
      return { ok: true, value: { groups: [], controls } };
    }
    case 'as-is':
      return { ok: true, value: collectAsIsOutput(records, budget) };
    case 'custom': {
      const assembly = buildCustomGroups(
        {
          rawGroups: readRawCustomGroups(input.document.source, budget),
          typedGroups: merge.structure.custom.groups,
          insertControls: merge.structure.custom.insertControls,
        },
        combined, budget
      );
      if (!assembly.ok) {
        return {
          ok: false,
          diagnostic: withCurrentProfileArtifact(assembly.diagnostic, input),
        };
      }
      // Gruppen- und Control-Liste der custom-Zusammenbauung.
      budget.admitWorkingNode();
      budget.admitWorkingNode();
      return {
        ok: true,
        value: { groups: [...assembly.groups], controls: [...assembly.controls] },
      };
    }
    default:
      return reject(
        PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.MERGE_STRUCTURE_UNRESOLVED,
        merge.path,
        currentProfileArtifact(input)
      );
  }
}

/** Phase 3 — Modify-Direktiven als Transformation über alle platzierten Controls. */
function collectModifyTransform(document: ProfileDocument, budget: ProfileResolutionBudget): ControlTransform {
  const setParameters = (document.view.modify?.setParameters ?? []).map((parameter) => toSetParameterDirective(parameter));
  const altersByControlId = new Map<string, LocatedAlterationDirective[]>();
  for (const [index, alterNode] of readRawAlters(document.source, budget).entries()) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    if (!isJsonContainer(alterNode)) continue;
    const directive = toAlterationDirective(alterNode, `/profile/modify/alters/${index}`, budget);
    if (directive.controlId === undefined) continue;
    const bucket = altersByControlId.get(directive.controlId) ?? [];
    bucket.push(directive);
    altersByControlId.set(directive.controlId, bucket);
  }
  return createControlTransform(setParameters, altersByControlId, budget);
}

/**
 * Baut das Metadaten-Handle: ererbte Mitglieder (ohne werkzeugspezifische
 * Felder), danach Stempel, gebundene OSCAL-Version und die beiden
 * Provenienzträger. Die Dokument-UUID gehört schema-gemäß an `catalog.uuid`,
 * nicht in die Metadaten.
 */
function emitMetadataHandle(
  graph: ReturnType<typeof createOscalDerivedGraph>,
  sourceMetadata: JsonObject,
  oscalVersion: string,
  topUuid: string,
  budget: ProfileResolutionBudget,
): DerivedObjectHandle {
  const inheritedMetadata = copyOwnDataMembersSkipping(sourceMetadata, [
    'uuid',
    'last-modified',
    'oscal-version',
    'props',
    'links',
  ], budget);
  const metadataHandle = emitValue(graph, inheritedMetadata, OUTPUT_BODY_MEMBER_DEPTH, budget) as DerivedObjectHandle;
  const metadataMemberDepth = OUTPUT_BODY_MEMBER_DEPTH + 1;
  budget.admitNode(metadataMemberDepth);
  graph.setObjectMember(metadataHandle, 'last-modified', PROFILE_RESOLUTION_TIMESTAMP);
  budget.admitNode(metadataMemberDepth);
  graph.setObjectMember(metadataHandle, 'oscal-version', oscalVersion);
  // Einträge der Trägerlisten liegen auf 5, ihre Mitglieder auf 6.
  const carrierEntryDepth = metadataMemberDepth + 1;
  const carrierMemberDepth = carrierEntryDepth + 1;

  const propsHandle = emitCarrierEntries(graph, ownDataValue(sourceMetadata, 'props'), budget);
  budget.admitNode(carrierEntryDepth);
  const toolProp = graph.object();
  budget.admitNode(carrierMemberDepth);
  graph.setObjectMember(toolProp, 'name', 'resolution-tool');
  budget.admitNode(carrierMemberDepth);
  graph.setObjectMember(toolProp, 'value', `${PROFILE_RESOLUTION_VALIDATOR.name}@${PROFILE_RESOLUTION_VALIDATOR.version}`);
  graph.pushArrayItem(propsHandle, toolProp);
  graph.setObjectMember(metadataHandle, 'props', propsHandle);

  const linksHandle = emitCarrierEntries(graph, ownDataValue(sourceMetadata, 'links'), budget);
  budget.admitNode(carrierEntryDepth);
  const sourceLink = graph.object();
  budget.admitNode(carrierMemberDepth);
  graph.setObjectMember(sourceLink, 'rel', 'source-profile');
  budget.admitNode(carrierMemberDepth);
  graph.setObjectMember(sourceLink, 'href', `urn:uuid:${topUuid}`);
  graph.pushArrayItem(linksHandle, sourceLink);
  graph.setObjectMember(metadataHandle, 'links', linksHandle);

  return metadataHandle;
}

/** Trägerliste: ererbte Einträge gefolgt vom projektspezifischen. */
function emitCarrierEntries(
  graph: ReturnType<typeof createOscalDerivedGraph>,
  inherited: unknown,
  budget: ProfileResolutionBudget,
): ReturnType<typeof graph.array> {
  // props/links hängen an `metadata` (Tiefe 3), die Trägerliste liegt also
  // auf 4 und ihre Einträge auf 5.
  const carrierDepth = OUTPUT_BODY_MEMBER_DEPTH + 1;
  const carrierEntryDepth = carrierDepth + 1;
  budget.admitNode(carrierDepth);
  const handle = graph.array();
  if (Array.isArray(inherited)) {
    for (const entry of ownArrayDataElements(inherited, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE)) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
      if (isJsonContainer(entry)) graph.pushArrayItem(handle, emitValue(graph, entry, carrierEntryDepth, budget));
    }
  }
  return handle;
}

/**
 * Back-matter fortgeführt MINUS die als Importbindung verbrauchten
 * Ressourcen; ohne verbleibende Ressourcen entfällt das Mitglied.
 */
function filteredBackMatter(
  sourceBody: JsonObject,
  consumedResourceUuids: ReadonlySet<string>,
  budget: ProfileResolutionBudget,
): JsonObject | null {
  const backMatter = ownDataValue(sourceBody, 'back-matter');
  if (!isJsonContainer(backMatter)) return null;

  const resources = ownDataValue(backMatter, 'resources');
  if (!Array.isArray(resources)) {
    budget.admitWorkingNode();
    return { ...backMatter };
  }

  // Gefilterte Ressourcenliste und der sie tragende back-matter-Knoten.
  budget.admitWorkingNode();
  const kept = ownArrayDataElements(resources, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE).filter((entry) => {
    if (!isJsonContainer(entry)) return true;
    const uuid = ownDataValue(entry, 'uuid');
    return !(typeof uuid === 'string' && consumedResourceUuids.has(uuid.toLowerCase()));
  });
  budget.admitWorkingNode();
  const filtered: JsonObject = { ...backMatter, resources: kept };
  if (kept.length === 0) delete filtered['resources'];
  return filtered;
}

const RESOURCE_FRAGMENT_PATTERN = /#([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/gi;

/** Sammelt UUID-Fragmente aus allen Stringwerten ohne Accessors auszuführen. */
function collectReferencedResourceUuids(values: readonly unknown[], budget: ProfileResolutionBudget): Set<string> {
  const referenced = new Set<string>();
  walkOwnContainers(values, (container) => {
    for (const key of Reflect.ownKeys(container)) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
      const descriptor = Object.getOwnPropertyDescriptor(container, key);
      if (descriptor === undefined || !('value' in descriptor)) continue;
      if (typeof descriptor.value !== 'string') continue;
      for (const match of descriptor.value.matchAll(RESOURCE_FRAGMENT_PATTERN)) {
        budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
        referenced.add(match[1]!.toLowerCase());
      }
    }
    return true;
  });
  return referenced;
}

/** Übernimmt referenzierte Quellressourcen in stabiler Import-/Quellordnung. */
function referencedSourceResources(
  records: readonly SelectionRecord[],
  referencedUuids: ReadonlySet<string>,
  budget: ProfileResolutionBudget,
): JsonObject[] {
  // Sammelliste der übernommenen Quellressourcen.
  budget.admitWorkingNode();
  const resources: JsonObject[] = [];
  for (const record of records) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const sourceBody = readRootBody(record.sourceDocument);
    const backMatter = ownDataValue(sourceBody, 'back-matter');
    if (!isJsonContainer(backMatter)) continue;
    const sourceResources = ownDataValue(backMatter, 'resources');
    if (!Array.isArray(sourceResources)) continue;
    for (const resource of ownArrayDataElements(sourceResources, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE)) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
      if (!isJsonContainer(resource)) continue;
      const uuid = ownDataValue(resource, 'uuid');
      if (typeof uuid === 'string' && referencedUuids.has(uuid.toLowerCase())) {
        resources.push(resource);
      }
    }
  }
  return resources;
}

/** Ergänzt Quellressourcen, bis kein mitgeführter Fragmentverweis mehr fehlt. */
function referencedSourceResourcesAtFixpoint(
  records: readonly SelectionRecord[],
  initialReferencedUuids: ReadonlySet<string>,
  budget: ProfileResolutionBudget,
): JsonObject[] {
  const referencedUuids = new Set(initialReferencedUuids);
  let resources = referencedSourceResources(records, referencedUuids, budget);

  while (true) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const discoveredUuids = collectReferencedResourceUuids(resources, budget);
    let changed = false;
    for (const uuid of discoveredUuids) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
      if (referencedUuids.has(uuid)) continue;
      referencedUuids.add(uuid);
      changed = true;
    }
    if (!changed) return resources;
    resources = referencedSourceResources(records, referencedUuids, budget);
  }
}

/** Entfernt UUID-Duplikate case-insensitiv; die erste Quelle gewinnt stabil. */
function uniqueResources(resources: readonly JsonObject[], budget: ProfileResolutionBudget): JsonObject[] {
  const seenUuids = new Set<string>();
  // Wird als `resources`-Mitglied des Ergebnis-back-matter übernommen.
  budget.admitWorkingNode();
  const unique: JsonObject[] = [];
  for (const resource of resources) {
    budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
    const uuid = ownDataValue(resource, 'uuid');
    if (typeof uuid === 'string') {
      const normalizedUuid = uuid.toLowerCase();
      if (seenUuids.has(normalizedUuid)) continue;
      seenUuids.add(normalizedUuid);
    }
    unique.push(resource);
  }
  return unique;
}

/** Verschmilzt referenzierte Quellressourcen mit unverbrauchtem Profil-Back-matter. */
function mergedBackMatter(
  profileBackMatter: JsonObject | null,
  records: readonly SelectionRecord[],
  referencedUuids: ReadonlySet<string>,
  budget: ProfileResolutionBudget,
): JsonObject | null {
  const profileResources = isJsonContainer(profileBackMatter)
    ? ownDataValue(profileBackMatter, 'resources')
    : undefined;
  // Zusammengeführte Ressourcenliste vor der Deduplizierung.
  budget.admitWorkingNode();
  const resources = uniqueResources([
    ...referencedSourceResourcesAtFixpoint(records, referencedUuids, budget),
    ...(Array.isArray(profileResources)
      ? ownArrayDataElements(profileResources, budget, PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE).filter(isJsonContainer)
      : []),
  ], budget);
  const merged = profileBackMatter === null
    ? {}
    : copyOwnDataMembersSkipping(profileBackMatter, ['resources'], budget);
  if (resources.length > 0) merged['resources'] = resources;
  return Object.keys(merged).length > 0 ? merged : null;
}

interface ResolvedCatalogEmission {
  readonly plan: Extract<ProfileResolutionPlan, { ok: true }>;
  /** Neueste Version des Teilgraphen dieses Profils. */
  readonly oscalVersion: string;
  readonly document: ProfileDocument;
  readonly topUuid: string;
  readonly derivedUuid: string;
  readonly groups: readonly JsonObject[];
  readonly controls: readonly JsonObject[];
  readonly records: readonly SelectionRecord[];
  readonly consumedResourceUuids: ReadonlySet<string>;
}

/**
 * Emittiert das Ergebnis ausschließlich über den kontrollierten Builder.
 * Metadaten und unverbrauchtes Profil-Back-matter bleiben erhalten;
 * referenzierte Quellressourcen werden davor in stabiler Import- und
 * Quellreihenfolge ergänzt. Die Dokument-UUID steht an `catalog.uuid`.
 */
function emitResolvedCatalog(input: ResolvedCatalogEmission, budget: ProfileResolutionBudget): DerivedJsonTree {
  const {
    oscalVersion,
    document,
    topUuid,
    derivedUuid,
    groups,
    controls,
    records,
    consumedResourceUuids,
  } = input;
  const graph = createOscalDerivedGraph();

  const sourceBody = readRootBody(document.source);
  const sourceMetadataValue = ownDataValue(sourceBody, 'metadata');
  const sourceMetadata = isJsonContainer(sourceMetadataValue) ? sourceMetadataValue : {};
  const metadataHandle = emitMetadataHandle(
    graph,
    sourceMetadata,
    oscalVersion,
    topUuid, budget
  );

  budget.admitNode(OUTPUT_BODY_DEPTH);
  const bodyHandle = graph.object();
  budget.admitNode(OUTPUT_BODY_MEMBER_DEPTH);
  graph.setObjectMember(bodyHandle, 'uuid', derivedUuid);
  graph.setObjectMember(bodyHandle, 'metadata', metadataHandle);
  if (groups.length > 0) {
    graph.setObjectMember(bodyHandle, 'groups', emitValue(graph, groups, OUTPUT_BODY_MEMBER_DEPTH, budget));
  }
  if (controls.length > 0) {
    graph.setObjectMember(bodyHandle, 'controls', emitValue(graph, controls, OUTPUT_BODY_MEMBER_DEPTH, budget));
  }
  const profileBackMatter = filteredBackMatter(sourceBody, consumedResourceUuids, budget);
  const referencedUuids = collectReferencedResourceUuids([
    sourceMetadata,
    groups,
    controls,
    profileBackMatter,
  ], budget);
  const backMatter = mergedBackMatter(
    profileBackMatter,
    records,
    referencedUuids, budget
  );
  if (backMatter !== null) {
    graph.setObjectMember(bodyHandle, 'back-matter', emitValue(graph, backMatter, OUTPUT_BODY_MEMBER_DEPTH, budget, 'after-back-matter-key'));
  }

  budget.admitNode(OUTPUT_ROOT_DEPTH);
  const rootHandle = graph.object();
  graph.setObjectMember(rootHandle, 'catalog', bodyHandle);
  return graph.finishRoot(rootHandle);
}

function resolveSingleProfile(input: SingleProfileInput, budget: ProfileResolutionBudget): { readonly ok: true; readonly tree: DerivedJsonTree } | { readonly ok: false; readonly diagnostic: OscalDiagnostic } {
  const phaseOne = collectPhaseOne(input, budget);
  if (!phaseOne.ok) return phaseOne;

  const structured = buildStructuredOutput(input, phaseOne.value.records, phaseOne.value.inclusions, budget);
  if (!structured.ok) return structured;

  const transform = collectModifyTransform(input.document, budget);
  const groups = structured.value.groups;
  // Transformierte Control-Liste des Ergebnisgraphen.
  budget.admitWorkingNode();
  const controls: JsonObject[] = [];
  for (const control of structured.value.controls) {
    const result = transform(control);
    if (!result.ok) return { ok: false, diagnostic: withCurrentProfileArtifact(result.diagnostic, input) };
    controls.push(result.value);
  }
  const groupDiagnostic = applyTransformToGroups(groups, transform, budget);
  if (groupDiagnostic !== undefined) return { ok: false, diagnostic: withCurrentProfileArtifact(groupDiagnostic, input) };

  // Interne Fragment-Links werden bewusst NICHT beschnitten: Das
  // unabhängige NIST-Orakel behält Verweise auf nicht aufgelöste Ziele
  // (pm-9/pm-24 in der LOW-Baseline), während das BSI-Werkzeug sie
  // entfernt (#SENS.8.6 in lieferkette). Die Werkzeuge widersprechen sich;
  // ADR-2-Verlustlosigkeit und das unabhängigere Orakel entscheiden — die
  // verbleibende BSI-Differenz ist als bekannte Differenz im Harniss
  // laut registriert und dem Review zur Entscheidung vorgelegt.

  const profileUuid = input.document.view.uuid;
  if (profileUuid === undefined) {
    const isTopProfile = input.artifactKey === input.plan.topProfileArtifactKey;
    return reject(
      isTopProfile
        ? PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.TOP_PROFILE_UUID_MISSING
        : PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.PROFILE_UUID_MISSING,
      '/uuid',
      currentProfileArtifact(input)
    );
  }
  const derivedUuid = deriveUuidV5(PROFILE_RESOLUTION_NAMESPACE_UUID, profileUuid);

  return {
    ok: true,
    tree: emitResolvedCatalog({
      plan: input.plan,
      oscalVersion: input.plan.oscalVersionsByArtifactKey.get(input.artifactKey)!,
      document: input.document,
      topUuid: profileUuid,
      derivedUuid,
      groups,
      controls,
      records: phaseOne.value.records,
      consumedResourceUuids: phaseOne.value.consumedResourceUuids,
    }, budget),
  };
}

/** Measures only this profile's work; dependencies are charged separately in plan order. */
function measureOwnBudget(budget: ProfileResolutionBudget): {
  readonly budget: ProfileResolutionBudget;
  readonly usage: () => ProfileResolutionBudgetUsage;
} {
  const before = budget.usage();
  let ownDepth = 0;
  return {
    budget: { ...budget, admitNode(depth) { budget.admitNode(depth); ownDepth = Math.max(ownDepth, depth); } },
    usage() {
      const after = budget.usage();
      const workUnitsByCategory = { ...after.workUnitsByCategory };
      for (const category of Object.values(PROFILE_RESOLUTION_WORK_UNITS)) {
        workUnitsByCategory[category] -= before.workUnitsByCategory[category];
      }
      return { workUnits: after.workUnits - before.workUnits, workUnitsByCategory,
        nodes: after.nodes - before.nodes, decodedBase64Bytes: after.decodedBase64Bytes - before.decodedBase64Bytes, maxDepth: ownDepth };
    },
  };
}

/**
 * Löst den gesamten Postorder-Plan vorwärts auf: Jedes importierte Profil
 * steht vor allen Importeuren und ist deshalb beim Zugriff bereits fertig.
 *
 * BUDGET: Der Lauf besitzt genau eine Budgetinstanz. Sie entsteht hier, wird
 * nach unten gereicht und nie über Verbundläufe hinweg wiederverwendet.
 * Optionale Execution-Daten kommen ausschließlich vom aufrufenden Domain-Code;
 * sie teilen validierte Zwischenergebnisse innerhalb eines Verbundlaufs.
 * Jede angeforderte Profilauflösung besitzt ihr eigenes unverändertes Budget.
 * Dokumentinhalt erreicht weder diese Execution-Daten noch Budgetgrenzen.
 *
 * FANGSTELLE: Das `try` hier ist die einzige im ganzen Auflösungsweg. Ein
 * Budgetabbruch verlässt die Tiefe als `ProfileResolutionBudgetExceeded` und
 * wird hier zu seiner bereits redigierten Diagnose; jede andere Ausnahme wird
 * auf einen redigierten Projektfehler abgebildet. In beiden Fällen verlässt
 * weder ein Teilergebnis noch ein Builder-Handle diese Funktion.
 */
export async function resolveProfile(
  request: ProfileResolutionRequest,
): Promise<ProfileResolutionOutcome> {
  const plan = request.plan;
  if (!plan.ok) return { ok: false, diagnostic: plan.diagnostic };

  const budget = createProfileResolutionBudget();

  try {
    const resolvedByArtifact = new Map<string, unknown>();
    for (const artifactKey of plan.order) {
      budget.spendWork(PROFILE_RESOLUTION_WORK_UNITS.IMPORT_EDGE);
      const document = request.profileViews.get(artifactKey);
      if (document === undefined) continue;
      const cached = request.execution?.resolvedCatalogs.get(artifactKey);
      if (cached !== undefined) {
        budget.replayCachedUsage(cached.usage);
        resolvedByArtifact.set(artifactKey, cached.tree);
        continue;
      }
      const measured = measureOwnBudget(budget);
      const outcome = resolveSingleProfile({
        artifactKey,
        document,
        plan,
        edgesByArtifactKey: request.edgesByArtifactKey,
        resolvedByArtifact,
      }, measured.budget);
      if (!outcome.ok) return outcome;
      const validated = await processClass2OscalValue(outcome.tree, {
        trustClass: 'class-2-local-user',
      });
      if (!validated.ok) {
        return {
          ok: false,
          diagnostic: withResolvedCatalogArtifact(
            validated.diagnostic,
            artifactKey,
            plan.oscalVersionsByArtifactKey.get(artifactKey)!,
          ),
        };
      }
      resolvedByArtifact.set(artifactKey, outcome.tree);
      request.execution?.resolvedCatalogs.set(artifactKey, { tree: outcome.tree, usage: measured.usage() });
    }

    const topLevel = plan.topProfileArtifactKey;
    const topDocument = request.profileViews.get(topLevel);
    if (!resolvedByArtifact.has(topLevel) || topDocument === undefined) {
      return reject(
        PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.TOP_PROFILE_UNRESOLVED,
        '/',
        plannedArtifact(plan, topLevel),
      );
    }
    return {
      ok: true,
      output: {
        tree: resolvedByArtifact.get(topLevel)! as DerivedJsonTree,
        trustClass: 'class-2-local-user',
        controllingTrustClass: topDocument.context.trustClass,
        oscalVersion: plan.oscalVersion,
        budgetUsage: budget.usage(),
        topProfileArtifactKey: topLevel,
      },
    };
  } catch (error) {
    if (error instanceof ProfileResolutionBudgetExceeded) {
      return { ok: false, diagnostic: error.diagnostic };
    }
    // Rohtext und Stapel der Ausnahme werden NICHT übernommen: Sie könnten
    // Dokumentfragmente tragen. Übrig bleibt der stabile Code.
    return reject(PROFILE_RESOLUTION_ENGINE_DIAGNOSTIC_CODES.INTERNAL_ERROR, '/');
  }
}
