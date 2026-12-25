import { isJsonObject, readArray, readString, type JsonObject } from '@/domain/jsonGuards';
import type { RawOscalProp } from '@/domain/models';
import { BUSINESS_PROCESS_COMPONENT_TYPE, normalizedText, PROJECT_PROPS_NAMESPACE as ns } from '@/domain/projectProps';
import { addSspItem, readSspValue } from '@/domain/sspAuthoring';
import { PROCESS_GOAL_KEYS, PROCESS_OWNER_ROLE, SSP_COMPONENT_PATH, type ProcessGoal } from '@/domain/sspProcessEditing';
import { processOwnerReferences } from '@/domain/sspProcessProjection';
import { deriveSspProcessProtection, type EffectiveProcessObjective } from '@/domain/sspProcessProtection';
import { localFragmentUuid } from '@/domain/referenceResolution';
import { processPriorities, targetProps, validateSspTargets, type TargetCategoryContext } from '@/domain/sspTargetObjects';
import { serializeWorkspaceJsonSorted } from '@/domain/workspaceJson';

/** Datenvertrag Prozess-CIA §6a: übernommene Prozess-Properties; Anwendungsbezüge und Nullfall bleiben im Quellverbund. */
const ADOPTED_PROPS = new Set(['process-id', 'process-priority', 'process-protection-category', ...PROCESS_GOAL_KEYS.map(goal => `process-protection-${goal}`)]);
const CATEGORY_NAMES = ['process-category-label', 'process-category-definition', 'process-category-mapping'] as const;
/** Abweichende Bezeichnung lässt die Zielbezeichnung stehen; kennt das Ziel die Kategorie, müssen Definition und Mapping in Vorhandensein und Inhalt gleich sein. */
const COMPARED_CATEGORY_NAMES = new Set(['process-category-definition', 'process-category-mapping']);

export type ProcessAdoptFailureCode =
  | 'SSP_PROCESS_ADOPT_NOT_FOUND'
  | 'SSP_PROCESS_ADOPT_EXISTS'
  | 'SSP_PROCESS_ADOPT_AMBIGUOUS'
  | 'SSP_PROCESS_ADOPT_PROCESS_ID_TAKEN'
  | 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED'
  | 'SSP_PROCESS_ADOPT_ROLE_DIFFERS'
  | 'SSP_PROCESS_ADOPT_PARTY_DIFFERS'
  | 'SSP_PROCESS_ADOPT_LOCATION_DIFFERS'
  | 'SSP_PROCESS_ADOPT_RESOURCE_UNRESOLVED'
  | 'SSP_PROCESS_ADOPT_CATEGORY_DIFFERS'
  | 'SSP_PROCESS_ADOPT_CATEGORY_LABEL_TAKEN'
  | 'SSP_PROCESS_ADOPT_RESULT_INVALID';

export type ProcessAdoptResult =
  | { readonly ok: true; readonly source: unknown }
  | { readonly ok: false; readonly code: ProcessAdoptFailureCode; readonly processUuid: string; readonly subject?: string };

function key(value: unknown): string | undefined {
  return typeof value === 'string' ? value.toLowerCase() : undefined;
}
function textKey(value: unknown): string {
  return typeof value === 'string' ? normalizedText(value) : '';
}
function same(a: unknown, b: unknown): boolean {
  return serializeWorkspaceJsonSorted(a) === serializeWorkspaceJsonSorted(b);
}
function components(source: unknown): JsonObject[] {
  return readArray(readSspValue(source, SSP_COMPONENT_PATH)).filter(isJsonObject);
}
function failure(processUuid: string) {
  return (code: ProcessAdoptFailureCode, subject?: string): ProcessAdoptResult => ({ ok: false, code, processUuid, ...(subject !== undefined && { subject }) });
}
function categoryProps(metadata: unknown, group: string, name: string): readonly RawOscalProp[] {
  return targetProps(metadata, name).filter(prop => prop.group === group);
}

/** Der übernommene Knoten: nur die Felder aus §6a, Status unverändert. */
function adoptedComponent(process: JsonObject): JsonObject {
  const copy: JsonObject = { uuid: process.uuid, type: process.type };
  for (const field of ['title', 'description', 'purpose', 'status'] as const) {
    if (process[field] !== undefined) copy[field] = structuredClone(process[field]);
  }
  const props = readArray<RawOscalProp>(process.props).filter(prop => isJsonObject(prop) && prop.ns === ns && ADOPTED_PROPS.has(prop.name));
  if (props.length) copy.props = structuredClone(props);
  const owner = readArray(process['responsible-roles']).filter(isJsonObject).filter(row => row['role-id'] === PROCESS_OWNER_ROLE);
  if (owner.length) copy['responsible-roles'] = structuredClone(owner);
  return copy;
}

/** Fügt Rollen oder Parteien hinzu, die im Ziel fehlen; gleiche Kennung mit anderem Inhalt bricht ab. Rollen-IDs gelten exakt, UUIDs ohne Groß-/Kleinschreibung. */
function mergeRows(metadata: JsonObject, field: 'roles' | 'parties' | 'locations', rows: readonly JsonObject[], id: 'id' | 'uuid'): string | false {
  const existing = readArray(metadata[field]).filter(isJsonObject);
  const added: JsonObject[] = [];
  const sameId = (a: unknown, b: unknown) => id === 'uuid' ? key(a) === key(b) : a === b;
  for (const row of rows) {
    const match = existing.filter(entry => sameId(entry[id], row[id]));
    if (match.length > 1 || (match.length === 1 && !same(match[0], row))) return readString(row.title) ?? readString(row.name) ?? String(row[id]);
    if (match.length === 0) added.push(structuredClone(row));
  }
  if (added.length) metadata[field] = [...readArray(metadata[field]), ...added];
  return false;
}

function sameCategoryProp(a: RawOscalProp | undefined, b: RawOscalProp | undefined): boolean {
  return a?.value === b?.value && (a?.remarks ?? '') === (b?.remarks ?? '');
}

/** Bezeichnungen sind über alle Gruppen eindeutig (`process-category-label`); eine neue darf keine Bezeichnung einer anderen Zielgruppe oder einer schon gesammelten Ergänzung tragen. */
function labelTaken(metadata: JsonObject, added: readonly RawOscalProp[], group: string, label: RawOscalProp): boolean {
  return [...targetProps(metadata, 'process-category-label'), ...added.filter(prop => prop.name === 'process-category-label')]
    .some(prop => prop.group !== group && textKey(prop.value) === textKey(label.value));
}

/** Sammelt die im Ziel fehlenden Properties einer Kategorie oder nennt den Widerspruch zwischen Quelle und Ziel. */
function missingCategoryProps(sourceMetadata: unknown, metadata: JsonObject, group: string, collected: readonly RawOscalProp[]): RawOscalProp[] | 'differs' | 'label-taken' {
  const added: RawOscalProp[] = [];
  // Ein im Ziel bekanntes Mapping darf einen offenen Quellwert nicht auflösen und umgekehrt.
  const known = CATEGORY_NAMES.some(name => categoryProps(metadata, group, name).length > 0);
  for (const name of CATEGORY_NAMES) {
    const from = categoryProps(sourceMetadata, group, name);
    const to = categoryProps(metadata, group, name);
    if (from.length > 1 || to.length > 1) return 'differs';
    if (known && COMPARED_CATEGORY_NAMES.has(name) && !sameCategoryProp(from[0], to[0])) return 'differs';
    if (from.length === 0 || to.length > 0) continue;
    if (name === 'process-category-label' && labelTaken(metadata, collected, group, from[0])) return 'label-taken';
    added.push(structuredClone(from[0]));
  }
  return added;
}

/** Ergänzt im Ziel fehlende Kategorie-Properties; abweichende Definition oder abweichendes Mapping bricht ab. */
function mergeCategories(source: unknown, metadata: JsonObject, process: JsonObject): { code: ProcessAdoptFailureCode; label: string } | false {
  const sourceMetadata = readSspValue(source, ['metadata']);
  const added: RawOscalProp[] = [];
  for (const group of new Set(targetProps(process, 'process-protection-category').map(prop => prop.value))) {
    if (typeof group !== 'string') continue;
    const missing = missingCategoryProps(sourceMetadata, metadata, group, added);
    if (typeof missing === 'string') {
      const label = readString(categoryProps(sourceMetadata, group, 'process-category-label')[0]?.value) ?? group;
      return { code: missing === 'differs' ? 'SSP_PROCESS_ADOPT_CATEGORY_DIFFERS' : 'SSP_PROCESS_ADOPT_CATEGORY_LABEL_TAKEN', label };
    }
    added.push(...missing);
  }
  if (added.length) metadata.props = [...readArray(metadata.props), ...added];
  return false;
}

/** Standorte, auf die die Parteien des Abschlusses verweisen; sonst die UUID des Standorts, der in der Quelle fehlt oder mehrdeutig ist. */
function partyLocations(source: unknown, parties: readonly JsonObject[]): JsonObject[] | string {
  const locations = readArray(readSspValue(source, ['metadata', 'locations'])).filter(isJsonObject);
  const found: JsonObject[] = [];
  for (const uuid of new Set(parties.flatMap(party => readArray(party['location-uuids']).map(key)))) {
    const matches = locations.filter(item => uuid !== undefined && key(item.uuid) === uuid);
    if (matches.length !== 1) return uuid ?? '';
    found.push(matches[0]);
  }
  return found;
}

/** Erste direkt in `process-owner` genannte Partei, die im Quell-SSP nicht genau einmal vorkommt; transitive Fehler und Zyklen nennen keine Partei. */
function unresolvedOwnerParty(source: unknown, process: JsonObject): string | undefined {
  const parties = readArray(readSspValue(source, ['metadata', 'parties'])).filter(isJsonObject);
  const owners = readArray(process['responsible-roles']).filter(isJsonObject).filter(row => row['role-id'] === PROCESS_OWNER_ROLE);
  return owners.flatMap(row => readArray(row['party-uuids']).filter((uuid): uuid is string => typeof uuid === 'string'))
    .find(uuid => parties.filter(party => key(party.uuid) === key(uuid)).length !== 1);
}

function resource(source: unknown, uuid: string): JsonObject | undefined {
  const matches = readArray(readSspValue(source, ['back-matter', 'resources'])).filter(isJsonObject).filter(item => key(item.uuid) === uuid);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Lokale `#`-Links übernommener Rollen, Parteien, Standorte und `process-owner`-Zeilen müssen im Ziel auf eine inhaltsgleiche Ressource zeigen; liefert sonst den Namen der Zeile. */
function unresolvedResource(source: unknown, target: unknown, rows: readonly JsonObject[]): string | undefined {
  for (const row of rows) {
    for (const link of readArray(row.links).filter(isJsonObject)) {
      const href = readString(link.href);
      const uuid = href === undefined ? null : localFragmentUuid(href);
      if (uuid === null) continue;
      const from = resource(source, uuid);
      const to = resource(target, uuid);
      if (!from || !to || !same(from, to)) return readString(row.title) ?? readString(row.name) ?? readString(row.uuid) ?? readString(row.id) ?? readString(row['role-id']) ?? '';
    }
  }
  return undefined;
}

/** Prozess-IDs sind je SSP nach NFC, Trim und ohne Groß-/Kleinschreibung eindeutig; liefert die Quell-ID, wenn das Ziel sie schon führt. */
function takenProcessId(process: JsonObject, target: unknown): string | undefined {
  const processId = readString(targetProps(process, 'process-id')[0]?.value);
  if (!processId?.trim()) return undefined;
  return components(target).some(item => item.type === BUSINESS_PROCESS_COMPONENT_TYPE
    && targetProps(item, 'process-id').some(prop => textKey(prop.value) === textKey(processId))) ? processId : undefined;
}

/**
 * Übernimmt einen Geschäftsprozess aus einem anderen SSP desselben Anwendungsbereichs (Datenvertrag Prozess-CIA §6a).
 * Jeder Abbruchfall wird vor jeder Änderung erkannt; Quelle und Ziel bleiben dann unverändert.
 */
export function adoptProcess(source: unknown, processUuid: string, target: unknown, categories?: TargetCategoryContext): ProcessAdoptResult {
  const fail = failure(processUuid);
  const matches = components(source).filter(item => key(item.uuid) === key(processUuid));
  if (matches.length > 1) return fail('SSP_PROCESS_ADOPT_AMBIGUOUS');
  const [process] = matches;
  if (process?.type !== BUSINESS_PROCESS_COMPONENT_TYPE) return fail('SSP_PROCESS_ADOPT_NOT_FOUND');
  if (components(target).some(item => key(item.uuid) === key(process.uuid))) return fail('SSP_PROCESS_ADOPT_EXISTS');
  const takenId = takenProcessId(process, target);
  if (takenId !== undefined) return fail('SSP_PROCESS_ADOPT_PROCESS_ID_TAKEN', takenId);
  let references: ReturnType<typeof processOwnerReferences>;
  try {
    references = processOwnerReferences(source, process);
  } catch {
    return fail('SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', unresolvedOwnerParty(source, process));
  }
  const locations = partyLocations(source, references.parties);
  if (typeof locations === 'string') return fail('SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', locations);
  const component = adoptedComponent(process);
  const ownerRows = readArray(component['responsible-roles']).filter(isJsonObject);
  const unresolved = unresolvedResource(source, target, [...references.roles, ...references.parties, ...locations, ...ownerRows]);
  if (unresolved !== undefined) return fail('SSP_PROCESS_ADOPT_RESOURCE_UNRESOLVED', unresolved);
  const next = addSspItem(target, SSP_COMPONENT_PATH, component);
  const metadata = readSspValue(next, ['metadata']);
  if (!isJsonObject(metadata)) return fail('SSP_PROCESS_ADOPT_NOT_FOUND');
  const role = mergeRows(metadata, 'roles', references.roles, 'id');
  if (role !== false) return fail('SSP_PROCESS_ADOPT_ROLE_DIFFERS', role);
  const party = mergeRows(metadata, 'parties', references.parties, 'uuid');
  if (party !== false) return fail('SSP_PROCESS_ADOPT_PARTY_DIFFERS', party);
  const location = mergeRows(metadata, 'locations', locations, 'uuid');
  if (location !== false) return fail('SSP_PROCESS_ADOPT_LOCATION_DIFFERS', location);
  const category = mergeCategories(source, metadata, process);
  if (category !== false) return fail(category.code, category.label);
  // Ein gültiges Ziel bleibt gültig: Jede weitere Projektregelverletzung durch die Übernahme bricht ab.
  const invalid = validateSspTargets(next, categories, false);
  if (invalid && !validateSspTargets(target, categories, false)) return fail('SSP_PROCESS_ADOPT_RESULT_INVALID', invalid.code);
  return { ok: true, source: next };
}

/** Mehrere Prozesse aus demselben Quell-SSP; ein Abbruch verwirft alle. */
export function adoptProcesses(source: unknown, processUuids: readonly string[], target: unknown, categories?: TargetCategoryContext): ProcessAdoptResult {
  let next = target;
  for (const uuid of processUuids) {
    const result = adoptProcess(source, uuid, next, categories);
    if (!result.ok) return result;
    next = result.source;
  }
  return { ok: true, source: next };
}

export interface ScopeSsp {
  readonly verbundId: string;
  readonly verbundName: string;
  readonly localId: string;
  readonly source: unknown;
}

export interface ProcessDescription {
  readonly verbundId: string;
  readonly verbundName: string;
  readonly localId: string;
  readonly uuid: string;
  readonly processId: string;
  readonly title: string;
  /** Mehrere verschiedene Werte stehen gemeinsam im Text; er ist dann keine gültige Priorität. */
  readonly priority: string;
  readonly ambiguousPriority: boolean;
  readonly objectives: Readonly<Record<ProcessGoal, EffectiveProcessObjective['value']>>;
  /** Die UUID trägt in diesem SSP mehr als eine Component, Anwendungen eingeschlossen. */
  readonly duplicated: boolean;
}

export type ProcessIdentityState = 'single' | 'multi' | 'identity-conflict';

export interface ProcessIdentity {
  readonly state: ProcessIdentityState;
  readonly descriptions: readonly ProcessDescription[];
  /** Andere UUID mit gleicher Prozess-ID oder gleichem Titel; Hinweis ohne Zustandswirkung. */
  readonly possibleDuplicate: boolean;
  readonly conflict?: 'duplicate-uuid' | 'process-id' | 'objectives';
}

const described = new WeakMap<ScopeSsp, ProcessDescription[]>();

/** Eine Beschreibung je Geschäftsprozess-Component; der Schutzbedarf gehört zur Component an derselben Position. Je `ScopeSsp`-Objekt wird einmal gerechnet. */
export function describeProcesses(ssp: ScopeSsp): ProcessDescription[] {
  const cached = described.get(ssp);
  if (cached) return cached;
  const result = describeUncached(ssp);
  described.set(ssp, result);
  return result;
}

function describeUncached(ssp: ScopeSsp): ProcessDescription[] {
  const counts = new Map<string, number>();
  for (const item of readArray(readSspValue(ssp.source, SSP_COMPONENT_PATH))) {
    const uuid = isJsonObject(item) ? key(item.uuid) : undefined;
    if (uuid !== undefined) counts.set(uuid, (counts.get(uuid) ?? 0) + 1);
  }
  const protection = new Map(deriveSspProcessProtection(ssp.source).processes.map(process => [Number(process.path.split('/').at(-1)), process]));
  return readArray(readSspValue(ssp.source, SSP_COMPONENT_PATH)).flatMap((item, index) => {
    const uuid = isJsonObject(item) ? key(item.uuid) : undefined;
    const effective = protection.get(index);
    if (!isJsonObject(item) || item.type !== BUSINESS_PROCESS_COMPONENT_TYPE || uuid === undefined || !effective) return [];
    const objectives = Object.fromEntries(PROCESS_GOAL_KEYS.map(goal => [goal, effective.objectives[goal].value])) as ProcessDescription['objectives'];
    const priorities = processPriorities(item);
    return [{ verbundId: ssp.verbundId, verbundName: ssp.verbundName, localId: ssp.localId, uuid,
      processId: readString(targetProps(item, 'process-id')[0]?.value) ?? '', title: readString(item.title) ?? '',
      priority: priorities.join(' und '), ambiguousPriority: priorities.length > 1, objectives, duplicated: (counts.get(uuid) ?? 0) > 1 }];
  });
}

/**
 * Scopeweite Prozessidentität (Datenvertrag Prozess-CIA §6a) über die SSPs eines Anwendungsbereichs.
 * Die Menge zeigt nur die übergebenen SSPs; sie belegt keine vollständige Prozessliste der Institution.
 */
export function deriveProcessIdentities(ssps: readonly ScopeSsp[]): ReadonlyMap<string, ProcessIdentity> {
  return identifyProcesses(ssps.flatMap(describeProcesses));
}

/** Wie `deriveProcessIdentities()`, aus bereits gelesenen Beschreibungen ohne die Dokumentquellen. */
export function identifyProcesses(all: readonly ProcessDescription[]): ReadonlyMap<string, ProcessIdentity> {
  const byUuid = new Map<string, ProcessDescription[]>();
  for (const description of all) {
    const list = byUuid.get(description.uuid);
    if (list) list.push(description);
    else byUuid.set(description.uuid, [description]);
  }
  const uuidsBy = (pick: (description: ProcessDescription) => string) => {
    const index = new Map<string, Set<string>>();
    for (const [uuid, descriptions] of byUuid) {
      for (const value of new Set(descriptions.map(pick).filter(Boolean))) {
        const uuids = index.get(value);
        if (uuids) uuids.add(uuid);
        else index.set(value, new Set([uuid]));
      }
    }
    return index;
  };
  const ids = uuidsBy(description => textKey(description.processId));
  const titles = uuidsBy(description => textKey(description.title));
  const identities = new Map<string, ProcessIdentity>();
  for (const [uuid, descriptions] of byUuid) {
    const [first] = descriptions;
    let conflict: ProcessIdentity['conflict'];
    // Zwei Components derselben UUID in einem SSP sind mehrdeutig, auch wenn eine davon eine Anwendung ist; keine wird ausgewählt.
    if (descriptions.some(description => description.duplicated)) conflict = 'duplicate-uuid';
    else if (descriptions.some(description => textKey(description.processId) !== textKey(first.processId))) conflict = 'process-id';
    else if (descriptions.some(description => PROCESS_GOAL_KEYS.some(goal => description.objectives[goal] !== first.objectives[goal]))) conflict = 'objectives';
    const others = (index: Map<string, Set<string>>, pick: (description: ProcessDescription) => string) =>
      descriptions.some(description => [...index.get(pick(description)) ?? []].some(other => other !== uuid));
    const possibleDuplicate = others(ids, description => textKey(description.processId)) || others(titles, description => textKey(description.title));
    let state: ProcessIdentityState = descriptions.length > 1 ? 'multi' : 'single';
    if (conflict) state = 'identity-conflict';
    identities.set(uuid, { state, descriptions, possibleDuplicate, ...(conflict && { conflict }) });
  }
  return identities;
}
