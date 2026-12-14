// =============================================================================
// Gemeinsamer Schreibpfad für Umsetzungsaussagen eines SSP (GSPP-611)
//
// Ein `implemented-requirement` wird über seine `uuid` adressiert, nie über
// einen gespeicherten Listenindex. Die Änderung läuft über die Patch-Primitive
// aus `sspAuthoring.ts` auf einem Pfad unterhalb dieses Datensatzes. Danach
// prüft der Schreibpfad, dass außerhalb des Datensatzes nichts verändert wurde
// und seine Identität (`uuid`, `control-id`) unverändert ist; sonst wird die
// Änderung abgewiesen und die Quelle bleibt. Referenzen werden nicht
// aufgelöst oder repariert: Eine unauflösbare `role-id`, `party-uuid` oder
// `component-uuid` bleibt stehen und erscheint weiter als Diagnose des
// Read-Models (`oscalSspAdapter.ts`).
// =============================================================================

import { uuidKey } from '@/adapters/oscalSspReaders';
import { isJsonObject, readArray, readString, type JsonObject } from '@/domain/jsonGuards';
import { enforceClass2ObjectGraphInvariants } from '@/domain/oscalObjectGraph';
import { readSspValue, SspPatchError, type SspPath } from '@/domain/sspAuthoring';
import { serializeWorkspaceJson } from '@/domain/workspaceJson';

/** Pfad der Umsetzungsaussagen unterhalb von `system-security-plan`. */
export const SSP_IMPLEMENTED_REQUIREMENTS_PATH = ['control-implementation', 'implemented-requirements'] as const;

/** Identitätsfelder eines `implemented-requirement`; der Schreibpfad ändert sie nie. */
const IDENTITY_FIELDS = ['uuid', 'control-id'] as const;

/**
 * Pfad des `implemented-requirement` mit dieser `uuid` (Vergleich über
 * `uuidKey()`). Kein Treffer meldet `SSP_ITEM_NOT_FOUND`, mehr als einer
 * `SSP_REQUIREMENT_AMBIGUOUS`: Ein mehrdeutiges Ziel wird nicht geraten.
 */
export function implementedRequirementPath(source: unknown, requirementUuid: string): SspPath {
  const key = uuidKey(requirementUuid);
  const matches = readArray(readSspValue(source, SSP_IMPLEMENTED_REQUIREMENTS_PATH)).flatMap((item, index) => {
    const uuid = isJsonObject(item) ? readString(item.uuid) : undefined;
    return uuid !== undefined && uuidKey(uuid) === key ? [index] : [];
  });
  if (matches.length === 0) throw new SspPatchError('SSP_ITEM_NOT_FOUND');
  if (matches.length > 1) throw new SspPatchError('SSP_REQUIREMENT_AMBIGUOUS');
  return [...SSP_IMPLEMENTED_REQUIREMENTS_PATH, matches[0]];
}

function requirementAt(source: unknown, path: SspPath): JsonObject | undefined {
  const item = readSspValue(source, path);
  return isJsonObject(item) ? item : undefined;
}

/**
 * Serialisierung für den Vergleich: Schlüssel in Quellreihenfolge, `-0` bleibt
 * von `0` unterscheidbar. Ein Wert ohne JSON-Darstellung gilt als Änderung.
 */
function graphText(source: unknown, code = 'SSP_REQUIREMENT_PATCH_OUTSIDE'): string {
  try {
    return serializeWorkspaceJson(source);
  } catch {
    throw new SspPatchError(code);
  }
}

/**
 * Prüft `value` gegen dieselbe Objektgraphgrenze wie der Autosave
 * (`enforceClass2ObjectGraphInvariants`) und auf JSON-Darstellbarkeit. Erst danach
 * ist `structuredClone` sicher: Funktionen, Array-Zusatzschlüssel, fremde
 * Prototypen und geteilte Container sind dann ausgeschlossen.
 */
function assertWorkspaceGraph(value: unknown, code: string): void {
  if (enforceClass2ObjectGraphInvariants(value)) throw new SspPatchError(code);
  graphText(value, code);
}

/** Die Quelle mit `replacement` an der Stelle des Datensatzes; dient nur dem Vergleich. */
function withRequirement(source: unknown, path: SspPath, replacement: JsonObject): string {
  const copy = structuredClone(source);
  const list = readSspValue(copy, path.slice(0, -1));
  if (!Array.isArray(list)) throw new SspPatchError('SSP_REQUIREMENT_PATCH_OUTSIDE');
  list[path.at(-1) as number] = replacement;
  return graphText(copy);
}

/**
 * Wendet `edit` auf genau ein `implemented-requirement` an. `edit` erhält eine
 * private Kopie der Quelle und den Pfad des Datensatzes und liefert die geänderte Quelle,
 * üblicherweise über `setSspValue`, `addSspItem`, `removeSspItem` oder
 * `moveSspItem` mit einem Pfad unterhalb dieses Pfads.
 *
 * Abgewiesen mit `SspPatchError` (die Quelle bleibt unverändert):
 * - `SSP_ITEM_NOT_FOUND` / `SSP_REQUIREMENT_AMBIGUOUS`: kein eindeutiges Ziel;
 * - `SSP_REQUIREMENT_IDENTITY`: `uuid` oder `control-id` des Datensatzes geändert;
 * - `SSP_REQUIREMENT_PATCH_OUTSIDE`: Änderung außerhalb des Datensatzes, etwa an
 *   Nachbardatensätzen, `metadata`, der Reihenfolge oder der Form der Liste;
 * - `SSP_REQUIREMENT_VALUE_INVALID`: der geänderte Datensatz verletzt die
 *   Objektgraphgrenze des Autosaves oder enthält einen Wert ohne JSON-Darstellung
 *   (`undefined`, `NaN`, `Infinity`, Funktion, geteilter Container).
 */
export function patchImplementedRequirement(
  source: unknown,
  requirementUuid: string,
  edit: (source: unknown, requirementPath: SspPath) => unknown,
): unknown {
  const path = implementedRequirementPath(source, requirementUuid);
  const before = structuredClone(requirementAt(source, path)!);
  const original = graphText(source);
  // `edit` erhält eine private Kopie: Eine In-place-Änderung oder ein Wurf nach einer Änderung erreicht die Quelle nie.
  const next = edit(structuredClone(source), path);
  const after = requirementAt(next, path);
  if (!after) throw new SspPatchError('SSP_REQUIREMENT_PATCH_OUTSIDE');
  if (IDENTITY_FIELDS.some((field) => after[field] !== before[field])) throw new SspPatchError('SSP_REQUIREMENT_IDENTITY');
  // Der geänderte Datensatz muss die Graphgrenze des Autosaves einhalten; sonst wäre der Entwurf nicht speicherbar.
  assertWorkspaceGraph(after, 'SSP_REQUIREMENT_VALUE_INVALID');
  // Liegt der Verstoß dann noch im Gesamtgraphen, liegt er außerhalb des Datensatzes (etwa ein Array-Zusatzschlüssel).
  assertWorkspaceGraph(next, 'SSP_REQUIREMENT_PATCH_OUTSIDE');
  // Außerhalb des Datensatzes muss die Quelle Wert für Wert und in derselben Reihenfolge gleich bleiben.
  if (withRequirement(next, path, before) !== original) throw new SspPatchError('SSP_REQUIREMENT_PATCH_OUTSIDE');
  return next;
}
