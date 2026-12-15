/**
 * Institutioneller Risikorahmen (BSI-Standard 300-1 § 2.11, Anhang 3 Nr. 1–8 und 10; Risikorahmenvertrag §4.1, ADR-15).
 * Der Rahmen liegt als `details.riskFramework` an genau einem aktiven Leitungsvorgabe-Eintrag mit Anlass „Weiterer ISMS-Gegenstand“.
 * Er dokumentiert die Inhalte der Institution; der Navigator erfindet keine Matrix, Skala oder Schwelle und weist die Autorisierung
 * durch die Institutionsleitung (Anhang 3 Nr. 9) nicht nach.
 */
import { isIssuedAt } from '@/domain/scopeBoundary';

/** Die sieben Slots in fester Reihenfolge. */
export const RISK_FRAMEWORK_SLOTS = [
  'identificationAssessmentProcedure', 'treatmentProcedure', 'roles', 'criteria', 'appetite', 'acceptanceCriteria', 'identificationBasis',
] as const;
export type RiskFrameworkSlotName = typeof RISK_FRAMEWORK_SLOTS[number];

/** Verfahrensslots verlangen eine Verankerung und mindestens einen Verfahrensbeleg. */
export const PROCEDURE_SLOTS: readonly RiskFrameworkSlotName[] = ['identificationAssessmentProcedure', 'treatmentProcedure'];

/** Entscheidungsgegenstand, den der Writer dem Rahmeneintrag gibt; erkannt wird der Rahmen an `details.riskFramework`. */
export const RISK_FRAMEWORK_SUBJECT = 'Institutioneller Risikorahmen';

export interface RiskFrameworkSlot {
  readonly content?: string;
  readonly source?: { readonly label: string; readonly version?: string; readonly issuedAt?: string };
  readonly responsibility?: { readonly role: string; readonly party: string };
  /** Teilmenge der `evidenceIds` des Rahmeneintrags. */
  readonly evidenceIds: readonly string[];
  /** Nur Verfahrensslots: Verankerung des Verfahrens in der Institution. */
  readonly anchoring?: string;
  /** Nur `criteria`: Bezugszeitraum der Eintrittshäufigkeit nach dem Dauervertrag. */
  readonly referencePeriod?: string;
}

/** Genau die sieben Slotnamen; `null` ist ein noch nicht begonnener Slot. */
export type RiskFramework = { readonly [K in RiskFrameworkSlotName]: RiskFrameworkSlot | null };

/** Externe Prüfer, die `scopeItems` bereitstellt; so bleibt dieses Modul frei von einem Importzyklus. */
export interface RiskFrameworkChecks {
  readonly text: (value: unknown) => boolean;
  readonly uuidSet: (value: unknown) => boolean;
  readonly source: (value: unknown) => boolean;
  readonly responsibility: (value: unknown) => boolean;
  readonly key: (id: string) => string;
}

const PERIOD = /^P([1-9]\d*)([YMWD])$/;

/**
 * Dauervertrag §3.3: genau eine Einheit Jahr, Monat, Woche oder Tag mit ganzer Zahl 1 bis 2^53 − 1 ohne führende Null;
 * keine Mischung, keine Umrechnung.
 */
export function isReferencePeriod(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = PERIOD.exec(value);
  return match !== null && Number(match[1]) <= Number.MAX_SAFE_INTEGER;
}

function closed(value: unknown, required: readonly string[], optional: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function slotOptional(slot: RiskFrameworkSlotName): string[] {
  const optional = ['content', 'source', 'responsibility'];
  if (PROCEDURE_SLOTS.includes(slot)) optional.push('anchoring');
  if (slot === 'criteria') optional.push('referencePeriod');
  return optional;
}

function validSlot(slot: RiskFrameworkSlotName, value: unknown, itemEvidence: ReadonlySet<string>, checks: RiskFrameworkChecks): boolean {
  if (value === null) return true;
  if (!closed(value, ['evidenceIds'], slotOptional(slot))) return false;
  const { content, anchoring, referencePeriod, evidenceIds } = value;
  return (content === undefined || checks.text(content)) && (anchoring === undefined || checks.text(anchoring))
    && (referencePeriod === undefined || isReferencePeriod(referencePeriod))
    && checks.source(value.source) && checks.responsibility(value.responsibility)
    && checks.uuidSet(evidenceIds) && (evidenceIds as string[]).every(id => itemEvidence.has(checks.key(id)));
}

/**
 * Rahmen in geschlossener Form: genau die sieben Slotnamen, jeder Slot `null` oder geschlossen; jede Slot-Beleg-ID steht auch in
 * `itemEvidenceIds` des Rahmeneintrags (Mengeninvariante).
 */
export function validRiskFramework(value: unknown, itemEvidenceIds: readonly string[], checks: RiskFrameworkChecks): value is RiskFramework {
  if (!closed(value, RISK_FRAMEWORK_SLOTS, [])) return false;
  const itemEvidence = new Set(itemEvidenceIds.map(checks.key));
  return RISK_FRAMEWORK_SLOTS.every(slot => validSlot(slot, value[slot], itemEvidence, checks));
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Ein einzelner Dateiname wie `Richtlinie.pdf` oder `Risikomanagement Richtlinie.pdf` beschreibt kein Verfahren und keine Kriterien:
 * auch mit Pfad, Versionspunkt oder Versionskomma (`Richtlinie_v1,2.pdf`), eine Zeile (ohne CR, LF, U+2028 und U+2029) ohne Satzzeichen oder Satzende vor der Endung,
 * deren Endung mit einem Buchstaben beginnt, mit höchstens sechs Wörtern und einer Dateiendung am Ende. Punkt oder Komma mit folgendem
 * Leerraum trennen Sätze oder Satzteile und machen den Text zur Beschreibung. Grenze: Ein Dateiname mit Komma und folgendem Leerraum
 * (`Risikomanagement, Version 2.pdf`) hat dieselbe Form wie eine kurze Beschreibung (`Appetit gering, Richtlinie.pdf`) und gilt als Inhalt.
 */
export function isBareFileName(value: string): boolean {
  const text = value.trim();
  const match = /^([^\r\n\u2028\u2029;:!?]+)\.[a-z][a-z0-9]{0,4}$/i.exec(text);
  if (match === null || /[.,]\s/.test(match[1]) || match[1].endsWith(',')) return false;
  return match[1].trim().split(/\s+/).length <= 6;
}

/** Fehlende Angaben eines Slots als `riskFramework.<slot>.<feld>`; ein nicht begonnener Slot meldet sich als Ganzes. */
export function riskFrameworkSlotMissing(name: RiskFrameworkSlotName, slot: RiskFrameworkSlot | null): string[] {
  const prefix = `riskFramework.${name}`;
  if (slot === null) return [prefix];
  const missing: string[] = [];
  if (!hasText(slot.content) || isBareFileName(slot.content ?? '')) missing.push(`${prefix}.content`);
  if (!hasText(slot.source?.label)) missing.push(`${prefix}.source.label`);
  if (!hasText(slot.source?.version) && !isIssuedAt(slot.source?.issuedAt)) missing.push(`${prefix}.source.stand`);
  if (!hasText(slot.responsibility?.role)) missing.push(`${prefix}.responsibility.role`);
  if (!hasText(slot.responsibility?.party)) missing.push(`${prefix}.responsibility.party`);
  if (PROCEDURE_SLOTS.includes(name)) {
    if (!hasText(slot.anchoring)) missing.push(`${prefix}.anchoring`);
    if (slot.evidenceIds.length === 0) missing.push(`${prefix}.evidenceIds`);
  }
  if (name === 'criteria' && !isReferencePeriod(slot.referencePeriod)) missing.push(`${prefix}.referencePeriod`);
  return missing;
}

/** Fehlende Angaben aller sieben Slots in Slotreihenfolge. */
export function riskFrameworkMissing(framework: RiskFramework): string[] {
  return RISK_FRAMEWORK_SLOTS.flatMap(name => riskFrameworkSlotMissing(name, framework[name]));
}

/** Leerer Rahmen mit sieben nicht begonnenen Slots. */
export function emptyRiskFramework(): RiskFramework {
  return Object.fromEntries(RISK_FRAMEWORK_SLOTS.map(slot => [slot, null])) as RiskFramework;
}

/** Entzieht eine Beleg-ID allen Slots; hält die Mengeninvariante, wenn der Eintrag den Beleg verliert. */
export function withoutSlotEvidence(framework: RiskFramework, evidenceId: string, key: (id: string) => string): RiskFramework {
  const target = key(evidenceId);
  return Object.fromEntries(RISK_FRAMEWORK_SLOTS.map(name => {
    const slot = framework[name];
    return [name, slot && { ...slot, evidenceIds: slot.evidenceIds.filter(id => key(id) !== target) }];
  })) as RiskFramework;
}
