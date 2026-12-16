import { useId, useLayoutEffect, useRef, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import {
  PROCEDURE_SLOTS, RISK_FRAMEWORK_SLOTS, RISK_FRAMEWORK_SUBJECT, isReferencePeriod, riskFrameworkMissing, riskFrameworkSlotMissing,
  type RiskFramework, type RiskFrameworkSlot, type RiskFrameworkSlotName,
} from '@/domain/riskFramework';
import { normalizeText } from '@/domain/scopeBoundary';
import { evidenceLabel, type EvidenceFinding, type EvidenceLabel } from '@/domain/scopeEvidence';
import type { FoundationDraft } from '@/domain/scopeFoundations';
import { hasRiskFramework, uuidKey, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FoundationActions, VersionNotice, VERSION_BAR } from '@/features/workspace/FoundationActions';
import { EvidencePickPage } from '@/features/workspace/EvidencePickPage';
import { EvidenceSection, EvidenceStateChip, ScopeStatusChip, useEvidenceFindings, useEvidencePick } from '@/features/workspace/ScopeEvidence';
import { FOUNDATION_PANEL, RISK_FRAMEWORK_SLOT_LABELS, SLOT_FIELD_LABELS, foundationFieldLabel } from '@/features/workspace/ScopeFoundationsSummary';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { useWorkspace } from '@/hooks/useWorkspace';

export type RiskFrameworkItem = Extract<ScopeContextItem, { category: 'leadership-input' }>;

/** Schlüssel des offenen Entwurfs eines noch nicht gespeicherten Rahmens. */
export const NEW_RISK_FRAMEWORK_KEY = 'risk-framework';

type FrameworkLabel = 'missing' | EvidenceLabel;

/** Zustand eines Slots oder des Rahmens: Belegbefunde vor fehlenden Angaben; ein externer Beleg hindert „Erfasst“ nicht. */
/** Slotbelege aller Slots, je ID einmal. */
function slotEvidenceIds(framework: RiskFramework): string[] {
  const ids = new Map<string, string>();
  for (const name of RISK_FRAMEWORK_SLOTS) for (const id of framework[name]?.evidenceIds ?? []) ids.set(uuidKey(id), id);
  return [...ids.values()];
}

function frameworkLabel(findings: readonly EvidenceFinding[], missing: number): EvidenceLabel {
  const label = evidenceLabel(findings, missing);
  return label === 'external' ? 'complete' : label;
}

function StateChip({ label }: Readonly<{ label: FrameworkLabel }>) {
  return label === 'missing' ? <ScopeStatusChip kind="missing" /> : <EvidenceStateChip label={label} />;
}

function Field({ name, label, value = '', type = 'text', hint, invalid }: Readonly<{
  name: string; label: string; value?: string; type?: 'text' | 'date' | 'multiline'; hint?: string; invalid?: boolean;
}>) {
  const id = useId();
  const hintId = useId();
  // Der Feldtyp gilt für die Lebensdauer der Feldinstanz: Entfernt die Eingabe den letzten Umbruch, bleibt das Textfeld samt Fokus bestehen.
  const [multiline] = useState(() => type === 'multiline' || /[\r\n]/.test(value));
  const common = {
    id, name, defaultValue: value, autoComplete: 'off', spellCheck: false, className: `mt-1 ${INPUT}`,
    ...(hint ? { 'aria-describedby': hintId } : {}), ...(invalid ? { 'aria-invalid': true } : {}),
  };
  return <div className="min-w-0">
    <label htmlFor={id} className="text-xs font-medium text-[var(--color-text-secondary)]">{label}</label>
    {/* Ein gespeicherter Wert mit Zeilenumbruch bleibt vollständig; ein einzeiliges Feld entfernte den Umbruch beim nächsten Speichern. */}
    {multiline ? <textarea {...common} rows={type === 'multiline' ? 3 : 2} /> : <input {...common} type={type} />}
    {hint && <p id={hintId} className={`mt-1 text-xs ${invalid ? 'text-[var(--color-danger-text)]' : 'text-[var(--color-text-secondary)]'}`}>{hint}</p>}
  </div>;
}

/**
 * Ein Feldwert ist unverändert, wenn er sich vom dargestellten Wert nur in der Schreibweise der Umbrüche unterscheidet: Ein Wert mit
 * Umbruch erscheint in einem Textfeld, das CR und CRLF zu LF vereinheitlicht. Jede andere Abweichung ist eine Bearbeitung.
 */
function unchanged(value: string, previous: string | undefined): previous is string {
  return value === previous?.replaceAll(/\r\n?/g, '\n');
}

/**
 * Ein Slot aus dem Formular; ohne jede Angabe bleibt er nicht begonnen (`null`). Ein ungültiger Bezugszeitraum bleibt als Eingabe stehen.
 * Ein unverändertes Feld behält den dargestellten Wert in seiner Schreibweise; ohne Belegauswahl im Formular bleiben die Slotbelege.
 */
function readSlot(name: RiskFrameworkSlotName, form: FormData, previous: RiskFrameworkSlot | null, choices: boolean): RiskFrameworkSlot | null {
  const shown: Record<string, string | undefined> = {
    content: previous?.content, sourceLabel: previous?.source?.label, sourceVersion: previous?.source?.version, sourceIssuedAt: previous?.source?.issuedAt,
    role: previous?.responsibility?.role, party: previous?.responsibility?.party, anchoring: previous?.anchoring, referencePeriod: previous?.referencePeriod,
  };
  const read = (field: string) => {
    const raw = form.get(`${name}.${field}`);
    const value = typeof raw === 'string' ? normalizeText(raw) : '';
    const before = shown[field];
    return unchanged(value, before) ? before : value;
  };
  const [content, label, version, issuedAt, role, party, anchoring, referencePeriod] =
    ['content', 'sourceLabel', 'sourceVersion', 'sourceIssuedAt', 'role', 'party', 'anchoring', 'referencePeriod'].map(read);
  const evidenceIds = choices
    ? form.getAll(`${name}.evidence`).filter((value): value is string => typeof value === 'string')
    : [...(previous?.evidenceIds ?? [])];
  if (![content, label, version, issuedAt, role, party, anchoring, referencePeriod].some(Boolean) && evidenceIds.length === 0) return null;
  return {
    ...(content ? { content } : {}),
    ...(label || version || issuedAt ? { source: { label, ...(version ? { version } : {}), ...(issuedAt ? { issuedAt } : {}) } } : {}),
    ...(role || party ? { responsibility: { role, party } } : {}),
    evidenceIds,
    ...(PROCEDURE_SLOTS.includes(name) && anchoring ? { anchoring } : {}),
    ...(name === 'criteria' && referencePeriod ? { referencePeriod } : {}),
  };
}

function draftFramework(item: RiskFrameworkItem | undefined, itemId: string, form: FormData, shown: RiskFramework | undefined): RiskFrameworkItem {
  // Die Belegauswahl steht nur bei einem gespeicherten Rahmen im Formular.
  const riskFramework = Object.fromEntries(RISK_FRAMEWORK_SLOTS.map(name => [name, readSlot(name, form, shown?.[name] ?? null, item !== undefined)])) as RiskFramework;
  return {
    ...(item?.content ? { content: item.content } : {}),
    ...(item?.source ? { source: item.source } : {}),
    ...(item?.responsibility ? { responsibility: item.responsibility } : {}),
    itemId,
    ...(form.get('reviewDueAt') ? { reviewDueAt: String(form.get('reviewDueAt')) } : {}),
    category: 'leadership-input',
    details: { ...item?.details, purpose: 'other', subjectTitle: RISK_FRAMEWORK_SUBJECT, riskFramework },
    evidenceIds: item?.evidenceIds ?? [],
    conflictsWith: item?.conflictsWith ?? [],
    supersedes: item?.supersedes ?? [],
  };
}

const FAILURES: Partial<Record<string, 'conflict' | 'exists'>> = { WORKSPACE_SAVE_CONFLICT: 'conflict', WORKSPACE_RISK_FRAMEWORK_EXISTS: 'exists' };

/** Der Rahmen mit Slotbelegen nur aus `evidenceIds`; entspricht der Bereinigung des Writers beim Entziehen eines Belegs. */
function withinEvidence(framework: RiskFramework, evidenceIds: readonly string[]): RiskFramework {
  const keys = new Set(evidenceIds.map(id => uuidKey(id)));
  return Object.fromEntries(RISK_FRAMEWORK_SLOTS.map(name => {
    const slot = framework[name];
    return [name, slot && { ...slot, evidenceIds: slot.evidenceIds.filter(id => keys.has(uuidKey(id))) }];
  })) as RiskFramework;
}

/** Ein Titel so, wie er sichtbar und als zugänglicher Name erscheint: Leerraum zusammengefasst, Ränder entfernt. */
/** Endet der Titel auf `(ID …)` ohne schließende Klammer in der ID? Prüft mit zwei Suchen statt eines Musters, also in linearer Zeit. */
function endsWithIdSuffix(title: string): boolean {
  const start = title.lastIndexOf('(ID ');
  return start >= 0 && title.indexOf(')', start) === title.length - 1;
}

function shownTitle(title: string): string {
  return title.replaceAll(/\s+/g, ' ').trim();
}

/**
 * Belegname für Vergleich und Auswahl. Belege mit gleichem sichtbarem Titel unterscheidet ihre vollständige `evidenceId`, ebenso jede
 * verwaiste Referenz und jeden Beleg, dessen Titel selbst auf `(ID …)` endet; so endet jeder erzeugte Name auf die eigene ID, kein Titel
 * gleicht einem erzeugten Namen, und jede ID trägt in Auswahl und Konfliktvergleich einen eigenen Namen.
 */
function evidenceName(evidence: WorkspaceScope['evidence'], evidenceId: string): string {
  const row = evidence.find(entry => uuidKey(entry.evidenceId) === uuidKey(evidenceId));
  if (!row) return `Verwaiste Referenz (ID ${evidenceId})`;
  const title = shownTitle(row.title);
  const twins = evidence.filter(entry => shownTitle(entry.title) === title).length > 1;
  return twins || endsWithIdSuffix(title) ? `${title} (ID ${row.evidenceId})` : title;
}

/** Der gespeicherte Rahmen im aktuellen Stand des Bereichs, ohne Eingabefelder; Slotbelege mit Titel. */
function CurrentFramework({ framework, evidence }: Readonly<{ framework: RiskFramework; evidence: WorkspaceScope['evidence'] }>) {
  const title = (evidenceId: string) => evidenceName(evidence, evidenceId);
  return <dl className="space-y-2">
    {RISK_FRAMEWORK_SLOTS.map(name => {
      const slot = framework[name];
      // Jede Angabe, die die eigene Eingabe beim Speichern ersetzen würde, steht hier.
      const parts = slot === null ? ['Nicht begonnen'] : [
        `Inhalt: ${slot.content ?? 'keiner'}`,
        ...(slot.anchoring ? [`Verankerung: ${slot.anchoring}`] : []),
        ...(slot.referencePeriod ? [`Bezugszeitraum: ${slot.referencePeriod}`] : []),
        ...(slot.source ? [`Quelle: ${[slot.source.label, slot.source.version, slot.source.issuedAt].filter(Boolean).join(', ')}`] : []),
        ...(slot.responsibility ? [`Zuständigkeit: ${[slot.responsibility.role, slot.responsibility.party].filter(Boolean).join(', ')}`] : []),
        slot.evidenceIds.length === 0 ? 'Belege: keine' : `Belege: ${slot.evidenceIds.map(title).join('; ')}`,
      ];
      return <div key={name}>
        <dt className="font-medium">{RISK_FRAMEWORK_SLOT_LABELS[name]}</dt>
        <dd className="wrap-anywhere whitespace-pre-line text-[var(--color-text-secondary)]">{parts.join(' · ')}</dd>
      </div>;
    })}
  </dl>;
}

function SlotSection({ name, slot, scope, stored }: Readonly<{
  name: RiskFrameworkSlotName; slot: RiskFrameworkSlot | null; scope: WorkspaceScope; stored?: RiskFrameworkItem;
}>) {
  const id = `risk-slot-${name}`;
  const findings = useEvidenceFindings(scope, slot ?? undefined);
  const missing = riskFrameworkSlotMissing(name, slot);
  const label: FrameworkLabel = slot === null ? 'missing' : frameworkLabel(findings, missing.length);
  const procedure = PROCEDURE_SLOTS.includes(name);
  const periodInvalid = name === 'criteria' && slot?.referencePeriod !== undefined && !isReferencePeriod(slot.referencePeriod);
  const choices = stored?.evidenceIds ?? [];
  const chosen = new Set(slot?.evidenceIds.map(id => uuidKey(id)));
  return <section className={`${FOUNDATION_PANEL} space-y-3`} aria-labelledby={id}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id={id} className="text-base font-semibold">{RISK_FRAMEWORK_SLOT_LABELS[name]}</h2>
      <StateChip label={label} />
    </div>
    {slot !== null && missing.length > 0 && <p className="text-sm text-[var(--color-text-secondary)]">
      Offene Angaben: {missing.map(path => SLOT_FIELD_LABELS[path.split('.').slice(2).join('.')] ?? path).join(', ')}
    </p>}
    <Field name={`${name}.content`} label="Inhalt" type="multiline" value={slot?.content}
      hint="Beschreibung aus der Quelle; ein bloßer Dateiname genügt nicht." />
    {procedure && <Field name={`${name}.anchoring`} label="Verankerung" type="multiline" value={slot?.anchoring} />}
    {name === 'criteria' && <Field name={`${name}.referencePeriod`} label="Bezugszeitraum der Eintrittshäufigkeit" value={slot?.referencePeriod}
      invalid={periodInvalid}
      hint={periodInvalid
        ? 'Ungültig. Zulässig ist genau eine Einheit: P<n>Y, P<n>M, P<n>W oder P<n>D, n ab 1 ohne führende Null.'
        : 'Eine Einheit, zum Beispiel P1Y für ein Jahr; keine Mischung, keine Umrechnung.'} />}
    <div className="grid gap-3 sm:grid-cols-3">
      <Field name={`${name}.sourceLabel`} label="Quelle" value={slot?.source?.label} />
      <Field name={`${name}.sourceVersion`} label="Version" value={slot?.source?.version} />
      <Field name={`${name}.sourceIssuedAt`} label="Datum" type="date" value={slot?.source?.issuedAt} />
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field name={`${name}.role`} label="Rolle" value={slot?.responsibility?.role} />
      <Field name={`${name}.party`} label="Zuständige Stelle" value={slot?.responsibility?.party} />
    </div>
    <fieldset className="space-y-1 text-sm">
      <legend className="text-xs font-medium text-[var(--color-text-secondary)]">{procedure ? 'Verfahrensbelege' : 'Belege'}</legend>
      {choices.length === 0 && <p className="text-[var(--color-text-secondary)]">
        {stored ? 'Dem Rahmen ist noch kein Beleg zugeordnet. Ordnen Sie Belege im Abschnitt „Belege“ zu.' : 'Belege sind nach dem ersten Speichern zuordenbar.'}
      </p>}
      {choices.map(evidenceId => {
        return <label key={evidenceId} className="flex min-h-touch items-center gap-2 desktop:min-h-0">
          <input type="checkbox" name={`${name}.evidence`} value={evidenceId} defaultChecked={chosen.has(uuidKey(evidenceId))} />
          <span className="wrap-anywhere">{evidenceName(scope.evidence, evidenceId)}</span>
        </label>;
      })}
    </fieldset>
  </section>;
}

/**
 * Editoransicht „Risikorahmen“: sieben Slots mit Inhalt, Quelle/Stand, Zuständigkeit und Belegen, die Verfahrensslots mit Verankerung
 * und Verfahrensbeleg, die Kriterien mit Bezugszeitraum. Gespeichert wird unter CAS auf den Anwendungsbereich; der offene Entwurf
 * überdauert einen Konflikt im Arbeitsspeicher des Tabs.
 */
export function RiskFrameworkEditor({ version, onVersion, scope, item, transferred = false, onClose, onSwitch }: Readonly<{
  scope: WorkspaceScope; item?: RiskFrameworkItem; transferred?: boolean; version?: boolean; onVersion?: () => void; onClose: (savedId?: string) => void; onSwitch?: (item: RiskFrameworkItem) => void;
}>) {
  const { writable, saveScopeItem, foundationDrafts } = useWorkspace();
  const key = item?.itemId ?? NEW_RISK_FRAMEWORK_KEY;
  const [opened] = useState(() => {
    const draft = foundationDrafts.get(scope.scopeId)?.get(key);
    const input = draft?.input ?? item;
    return { base: draft?.base ?? scope.savedAt, input: input && hasRiskFramework(input) ? input : undefined, itemId: input?.itemId ?? crypto.randomUUID() };
  });
  const [base, setBase] = useState(opened.base);
  const [framework, setFramework] = useState<RiskFramework | undefined>(opened.input?.details.riskFramework);
  // Ein ersetzter Rahmen ist nicht mehr aktiv und gilt wie in der Übersicht nicht als gespeicherter Stand.
  const replaced = new Set(scope.items.flatMap(row => row.supersedes.map(id => uuidKey(id))));
  const stored = item && scope.items.find((row): row is RiskFrameworkItem =>
    uuidKey(row.itemId) === uuidKey(item.itemId) && hasRiskFramework(row) && !replaced.has(uuidKey(row.itemId)));
  // Ohne gespeicherten Rahmen tragen die Slotbelege des erhaltenen Entwurfs den Gesamtzustand.
  const findings = useEvidenceFindings(scope, stored ?? (framework && { evidenceIds: slotEvidenceIds(framework) }));
  const missing = framework ? riskFrameworkMissing(framework) : [];
  const overall: FrameworkLabel = framework ? frameworkLabel(findings, missing.length) : 'missing';
  const [choosing, setChoosing] = useState(false);
  const [dirty, setDirty] = useState(() => foundationDrafts.get(scope.scopeId)?.has(key) ?? false);
  const [busy, setBusy] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  // Eine übertragene Eingabe steht dem vorhandenen Rahmen gegenüber, bis sie verglichen ist.
  const [failure, setFailure] = useState<'conflict' | 'failed' | 'period' | 'exists' | undefined>(transferred ? 'conflict' : undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const error = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { if (failure) error.current?.focus(); }, [failure]);
  const pick = useEvidencePick();
  // Entfällt der gespeicherte Rahmen während der Belegauswahl, endet sie; der Editor mit Entwurf und Hinweis wird wieder sichtbar.
  const [targetLost, setTargetLost] = useState(false);
  if (choosing && !stored) setChoosing(false);
  if (pick.picking && !stored) {
    pick.close();
    setTargetLost(true);
  }
  useLayoutEffect(() => { if (targetLost) heading.current?.focus(); }, [targetLost]);

  const remember = (form: HTMLFormElement, compared = base): FoundationDraft => {
    setDirty(true);
    const input = draftFramework(stored ?? (version ? item : undefined), opened.itemId, new FormData(form), framework);
    const draft = { base: compared, input };
    const drafts = foundationDrafts.get(scope.scopeId) ?? new Map<string, FoundationDraft>();
    drafts.set(key, draft);
    foundationDrafts.set(scope.scopeId, drafts);
    setFramework(input.details.riskFramework);
    return draft;
  };
  const discard = () => {
    const drafts = foundationDrafts.get(scope.scopeId);
    drafts?.delete(key);
    if (drafts?.size === 0) foundationDrafts.delete(scope.scopeId);
  };
  const conflict = failure === 'conflict';

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (choosing || !writable || busy || evidenceBusy || conflict) return;
    const draft = remember(event.currentTarget);
    const period = draft.input.category === 'leadership-input' ? draft.input.details.riskFramework?.criteria?.referencePeriod : undefined;
    if (period !== undefined && !isReferencePeriod(period)) { setFailure('period'); return; }
    setBusy(true);
    const result = await saveScopeItem(scope.scopeId, draft.base, draft.input);
    setBusy(false);
    if (result.ok) onClose(opened.itemId);
    else setFailure(FAILURES[result.diagnostic.code] ?? 'failed');
  }
  // Bei einem neuen Rahmen: ein inzwischen in einem anderen Tab angelegter aktiver Rahmen des Bereichs.
  const rival = item ? undefined : scope.items.find((row): row is RiskFrameworkItem => hasRiskFramework(row) && !replaced.has(uuidKey(row.itemId)));
  const current = stored ?? rival;
  // Erst der nachgelesene Stand des Bereichs ist ein neuer Vergleichsstand; ein bestehender Rahmen muss darin noch aktiv vorliegen,
  // und ein neuer Rahmen darf keinem inzwischen angelegten gegenüberstehen.
  const reread = conflict && scope.savedAt !== base;
  const canCompare = reread && (item ? stored !== undefined : rival === undefined);
  const acceptComparison = () => {
    if (!writable || !canCompare || !formRef.current) return;
    remember(formRef.current, scope.savedAt);
    setBase(scope.savedAt);
    setFailure(undefined);
    heading.current?.focus();
  };
  // Wechsel zum vorhandenen Rahmen: Die eigene Eingabe wird dessen Entwurf auf dem alten Vergleichsstand, nichts wird gespeichert;
  // der Editor des vorhandenen Rahmens zeigt sie neben dessen Speicherstand.
  const switchToRival = () => {
    if (!rival || !formRef.current) return;
    const draft = remember(formRef.current);
    discard();
    const own = draft.input.category === 'leadership-input' ? draft.input.details.riskFramework : undefined;
    if (own) {
      const drafts = foundationDrafts.get(scope.scopeId) ?? new Map<string, FoundationDraft>();
      drafts.set(rival.itemId, { base: draft.base, input: { ...rival, details: { ...rival.details, riskFramework: withinEvidence(own, rival.evidenceIds) } } });
      foundationDrafts.set(scope.scopeId, drafts);
    }
    onSwitch?.(rival);
  };
  // Ein Belegschreibvorgang schreibt den Bereich fort; war er auf dem Vergleichsstand, rückt dieser nach.
  // Ein entzogener Beleg verschwindet auch aus den Slots von Formularzustand und Entwurf, wie der Writer ihn den gespeicherten Slots entzieht.
  const rebase = (expected: string, written: WorkspaceScope) => {
    const row = written.items.find((entry): entry is RiskFrameworkItem => uuidKey(entry.itemId) === uuidKey(opened.itemId) && hasRiskFramework(entry));
    const evidenceIds = row?.evidenceIds ?? [];
    const drafts = foundationDrafts.get(scope.scopeId);
    const current = drafts?.get(key);
    const moved = base === expected;
    if (drafts && current && hasRiskFramework(current.input)) {
      drafts.set(key, {
        base: moved ? written.savedAt : current.base,
        input: { ...current.input, evidenceIds, details: { ...current.input.details, riskFramework: withinEvidence(current.input.details.riskFramework, evidenceIds) } },
      });
    }
    setFramework(previous => previous && withinEvidence(previous, evidenceIds));
    if (moved) setBase(written.savedAt);
  };
  const closePick = (expected?: string, written?: WorkspaceScope) => {
    if (expected !== undefined && written) rebase(expected, written);
    pick.close();
  };
  // Ein offener Slot nennt Slot und Feld; die Liste folgt der Slotreihenfolge.
  const missingText = missing.map(path => foundationFieldLabel(path));
  return <>
    {pick.picking && stored && <EvidencePickPage scope={scope} item={stored} label="Risikorahmen" onClose={() => closePick()} onSaved={closePick} />}
    <div hidden={pick.picking} className="space-y-4">
      <div hidden={choosing} className="space-y-4">
        <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">{version ? 'Neue Version · Risikorahmen' : `Risikorahmen ${item ? 'bearbeiten' : 'erfassen'}`}</h1>
        <WorkspaceNotices />
        {targetLost && !stored && <output className="block max-w-3xl text-sm text-[var(--color-warning-text)]">
          Der Rahmen ist im aktuellen Speicherstand nicht mehr aktiv. Die Belegauswahl wurde beendet. Die Eingabe bleibt erhalten.
        </output>}
        <section className={`${FOUNDATION_PANEL} max-w-3xl space-y-2 text-sm`} aria-labelledby="risk-framework-state">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="risk-framework-state" className="text-base font-semibold">{RISK_FRAMEWORK_SUBJECT}</h2>
            <StateChip label={overall} />
          </div>
          {missingText.length > 0 && <p className="wrap-anywhere text-[var(--color-text-secondary)]">Offene Angaben: {missingText.join(', ')}</p>}
          <p className="text-[var(--color-text-secondary)]">Rahmenautorisierung: nicht nachgewiesen</p>
        </section>
      </div>
      <form aria-describedby={version ? 'version-note' : undefined} ref={formRef} className={choosing ? 'flex min-h-[calc(100dvh-6rem)] max-w-3xl flex-col gap-4 desktop:min-h-0' : 'max-w-3xl space-y-4'} noValidate onSubmit={event => void save(event)}
        onChange={event => {
          if (!writable || busy) return;
          const { input } = remember(event.currentTarget);
          // Ein korrigierter Bezugszeitraum beendet nur den Zeitraumhinweis; Konflikt- und Speicherhinweise bleiben.
          const period = input.category === 'leadership-input' ? input.details.riskFramework?.criteria?.referencePeriod : undefined;
          if (failure === 'period' && (period === undefined || isReferencePeriod(period))) setFailure(undefined);
        }}>
        <div hidden={choosing} className="space-y-4">
          {version && item && <VersionNotice item={item} />}
          <fieldset disabled={!writable || busy} className="space-y-4">
            {RISK_FRAMEWORK_SLOTS.map(name => <SlotSection key={name} name={name} slot={framework?.[name] ?? null} scope={scope} stored={stored} />)}
            <Field name="reviewDueAt" label="Prüfen bis (optional)" type="date" value={opened.input?.reviewDueAt} />
          </fieldset>
          {version && <section className={FOUNDATION_PANEL}><h2 className="font-semibold">Belege</h2>Belege werden nach dem Speichern zugeordnet.</section>}
          {stored && <EvidenceSection scope={scope} item={stored} label="Risikorahmen" onPick={pick.open} onWritten={rebase} locked={busy} onBusy={setEvidenceBusy} />}
        </div>
        {stored && onVersion && <FoundationActions scope={scope} item={stored} base={base}
          dirty={dirty} locked={busy || evidenceBusy || conflict} onBusy={setEvidenceBusy} onWritten={rebase}
          picking={choosing} setPicking={setChoosing} onVersion={onVersion} />}
        <div hidden={choosing} className={version && !choosing ? 'contents' : 'space-y-4'}>
          {failure && <p ref={error} role="alert" tabIndex={-1} className="text-sm text-[var(--color-danger-text)]">
            {failure === 'period' && 'Der Bezugszeitraum ist ungültig. Nichts gespeichert. Die Eingabe bleibt erhalten.'}
            {conflict && 'Der Anwendungsbereich wurde zwischenzeitlich geändert. Die Eingabe bleibt erhalten. Prüfen Sie den aktuellen Speicherstand vor dem nächsten Speichern.'}
            {failure === 'failed' && 'Lokal speichern fehlgeschlagen. Die Eingabe bleibt erhalten.'}
            {failure === 'exists' && 'Im Anwendungsbereich besteht bereits ein Risikorahmen. Nichts gespeichert. Die Eingabe bleibt erhalten.'}
          </p>}
          {conflict && <section aria-labelledby="risk-framework-current" className={`${FOUNDATION_PANEL} space-y-3 text-sm`}>
            <h2 id="risk-framework-current" className="text-base font-semibold">Aktueller Speicherstand</h2>
            {reread && current?.details.riskFramework && <CurrentFramework framework={current.details.riskFramework} evidence={scope.evidence} />}
            {reread && rival && <p>Im Anwendungsbereich ist inzwischen ein Risikorahmen angelegt. Ein zweiter wird nicht gespeichert; übertragen Sie Ihre Eingabe in diesen Rahmen.</p>}
            {reread && rival && onSwitch && <Button variant="secondary" className={ROW_BUTTON} disabled={!writable} onClick={switchToRival}>Eingabe in vorhandenen Rahmen übertragen</Button>}
            {canCompare && !current && <p>Der neue Rahmen ist noch offen.</p>}
            {!reread && <p>Ein neuerer aktiver Stand ist für diesen Rahmen noch nicht verfügbar.</p>}
            {reread && item && !stored && <p>Dieser Rahmen ist im aktuellen Speicherstand nicht mehr aktiv.</p>}
            {canCompare && <Button variant="secondary" className={ROW_BUTTON} disabled={!writable} onClick={acceptComparison}>Als Vergleichsstand übernehmen</Button>}
          </section>}
          <div className={version ? VERSION_BAR : 'flex flex-wrap gap-2'}>
            {writable && <Button type="submit" className={ROW_BUTTON} disabled={busy || evidenceBusy || conflict}>{version ? 'Neue Version speichern' : 'Speichern'}</Button>}
            <Button variant="secondary" className={ROW_BUTTON} disabled={busy || evidenceBusy} onClick={() => { discard(); onClose(); }}>Abbrechen</Button>
          </div>
        </div>
      </form>
    </div>
  </>;
}
