import { useId } from 'react';
import { Badge, type BadgeVariant } from '@/components/Badge';
import { startDeviation, type OrderProcess, type ProcessOrder } from '@/domain/sspProcessOrder';
import { PROCESS_GOALS, PROCESS_GOAL_KEYS, type ProcessGoal } from '@/domain/sspProcessEditing';
import { UuidText } from '@/features/workspace/DocumentMarks';
import { GOAL_LETTERS, VALUE_LABELS } from '@/features/workspace/ssp/SspProcessAdoptDialog';
import { StartRecommendation } from '@/features/workspace/StartRecommendation';
import { DESKTOP_QUERY } from '@/hooks/breakpointQueries';
import { useMediaQuery } from '@/hooks/useMediaQuery';

export type Tone = 'neutral' | 'warning' | 'error' | 'complete';
const TONES: Readonly<Record<Tone, BadgeVariant>> = { neutral: 'outline', warning: 'soll', error: 'muss', complete: 'kann' };
export function Chip({ text, tone }: Readonly<{ text: string; tone: Tone }>) {
  return <Badge variant={TONES[tone]}>{text}</Badge>;
}

const APPROVALS = {
  current: { text: 'Freigabe aktuell', tone: 'complete' },
  missing: { text: 'Freigabe fehlt', tone: 'neutral' },
  stale: { text: 'Freigabe überholt', tone: 'warning' },
  withdrawn: { text: 'Freigabe zurückgenommen', tone: 'neutral' },
  invalid: { text: 'Freigabe ungültig', tone: 'error' },
} as const;
const TH = 'px-3 py-2 text-left align-top text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]';
const TD = 'h-11 px-3 py-2 align-middle';
const GOAL_LINE = 'border-l border-[var(--color-border-subtle)]';
const MUTED = 'text-xs text-[var(--color-text-secondary)]';

const distinct = (values: readonly string[]) => [...new Set(values)];
const priorityText = (process: OrderProcess) => process.priorities.join(' / ');
const verbundText = (process: OrderProcess) => distinct(process.descriptions.map(row => row.verbundName)).sort((a, b) => a.localeCompare(b, 'de')).join(', ');

/** Bewertung eines Schutzziels; abweichende Beschreibungen desselben Prozesses stehen nebeneinander. */
function GoalValue({ process, goal }: Readonly<{ process: OrderProcess; goal: ProcessGoal }>) {
  const values = [...new Set(process.descriptions.map(row => row.objectives[goal]))];
  return <span className={values.includes('hoch') ? 'font-semibold' : undefined}>{values.map(value => VALUE_LABELS[value]).join(' / ')}</span>;
}

function GoalName({ goal }: Readonly<{ goal: ProcessGoal }>) {
  return <span title={PROCESS_GOALS[goal]}>{GOAL_LETTERS[goal]}<span className="sr-only"> {PROCESS_GOALS[goal]}</span></span>;
}

function GoalGrid({ process }: Readonly<{ process: OrderProcess }>) {
  return <p className="grid max-w-66 grid-cols-3">
    {PROCESS_GOAL_KEYS.map(goal => <span key={goal}><span className={`${MUTED} mr-1`}><GoalName goal={goal} /></span> <GoalValue process={process} goal={goal} /></span>)}
  </p>;
}

function ProcessChips({ process }: Readonly<{ process: OrderProcess }>) {
  const { priorities, priority, identity, descriptions } = process;
  return <>
    {priorities.length > 1 && <Chip text="Priorität weicht ab" tone="error" />}
    {priorities.length < 2 && priority === null && <Chip text="Priorität fehlt" tone="warning" />}
    {identity.conflict && <Chip text="Identitätskonflikt" tone="error" />}
    {[...new Set(descriptions.map(row => row.approval))].map(state => <Chip key={state} {...APPROVALS[state]} />)}
  </>;
}

const hasChanges = ({ state, causes }: ProcessOrder) => state === 'stale' && causes.some(cause => cause.change);

/** Änderungen eines Prozesses seit der Freigabe; der Verbund steht dabei, sobald sie nicht jede Beschreibung betreffen. */
function RowChanges({ order, process }: Readonly<{ order: ProcessOrder; process: OrderProcess }>) {
  const changes = order.causes.flatMap(({ change }) => change?.processUuid === process.uuid ? [change] : []);
  const places = distinct(process.descriptions.map(row => row.place));
  return distinct(changes.flatMap(change => change.labels)).map(label => {
    const affected = distinct(changes.filter(change => change.labels.includes(label)).map(change => change.place));
    const everywhere = affected.length === places.length && affected.every(place => places.includes(place));
    return <span key={label} className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <Chip text={label} tone="warning" />{!everywhere && <span className="text-xs wrap-anywhere"><UuidText text={affected.join(', ')} /></span>}
    </span>;
  });
}

/** `presented`: Vorlage im Freigabedialog, ohne Freigabestände der Beschreibungen; eine Vorlage hat nur aktuelle. */
function ProcessTable({ order, label, presented }: Readonly<{ order: ProcessOrder; label: string; presented: boolean }>) {
  const changed = !presented && hasChanges(order);
  return <div className="overflow-hidden rounded-md border border-[var(--color-border-default)]">
    <table aria-label={label} className="w-full border-collapse text-sm">
      <thead className="border-b border-[var(--color-border-default)] bg-[var(--color-surface-subtle)]">
        <tr>
          {['Priorität', 'Prozess', 'Verbund'].map(title => <th key={title} scope="col" rowSpan={2} className={TH}>{title}</th>)}
          <th scope="colgroup" colSpan={3} className={`${TH} ${GOAL_LINE} border-b`}>Schutzziele</th>
          {!presented && <th scope="col" rowSpan={2} className={TH}>Freigabe der Beschreibung</th>}
          {changed && <th scope="col" rowSpan={2} className={TH}>Seit der Freigabe</th>}
        </tr>
        <tr>{PROCESS_GOAL_KEYS.map(goal => <th key={goal} scope="col" className={`${TH} ${GOAL_LINE} w-18`}><GoalName goal={goal} /></th>)}</tr>
      </thead>
      <tbody className="divide-y divide-[var(--color-border-subtle)]">
        {order.processes.map(process => <tr key={process.uuid}>
          <td className={`${TD} tabular-nums`}>{priorityText(process) || '–'}</td>
          <th scope="row" className={`${TD} text-left font-semibold wrap-anywhere hyphens-auto`}>{process.name}</th>
          <td className={`${TD} wrap-anywhere hyphens-auto`}>{verbundText(process)}</td>
          {PROCESS_GOAL_KEYS.map(goal => <td key={goal} className={`${TD} ${GOAL_LINE}`}><GoalValue process={process} goal={goal} /></td>)}
          {!presented && <td className={TD}><span className="flex flex-wrap gap-1.5"><ProcessChips process={process} /></span></td>}
          {changed && <td className={TD}><span className="flex flex-wrap gap-1.5"><RowChanges order={order} process={process} /></span></td>}
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function ProcessCards({ order, label }: Readonly<{ order: ProcessOrder; label: string }>) {
  const changed = hasChanges(order);
  return <ul aria-label={label} className="space-y-3">
    {order.processes.map(process => <li key={process.uuid} className="space-y-1.5 rounded-md border border-[var(--color-border-default)] p-3 text-sm">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="min-w-0 grow basis-32 font-semibold wrap-anywhere">{process.name}</span>
        {process.priorities.length > 0 && <span className={`${MUTED} max-w-full tabular-nums`}>Priorität {priorityText(process)}</span>}
      </p>
      <p className={`${MUTED} wrap-anywhere`}>{verbundText(process)}</p>
      <GoalGrid process={process} />
      <p className="flex flex-wrap gap-1.5"><ProcessChips process={process} />{changed && <RowChanges order={order} process={process} />}</p>
    </li>)}
  </ul>;
}

/** Geschäftsprozesse nach Priorität: am Desktop als Tabelle, sonst als Karten. */
export function ProcessList({ order }: Readonly<{ order: ProcessOrder }>) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const label = 'Geschäftsprozesse nach Priorität';
  return desktop ? <ProcessTable order={order} label={label} presented={false} /> : <ProcessCards order={order} label={label} />;
}

/** Hinweis nach dem GS++-Mapping („hoch“ vor „normal“); er sperrt nichts und ändert keinen Zustand. */
export function StartDeviation({ order }: Readonly<{ order: ProcessOrder }>) {
  const found = startDeviation(order);
  if (!found) return null;
  // Kurz über die Prozess-ID; ist sie mehrfach vergeben, unterscheidet nur der volle Name.
  const ids = order.processes.map(process => process.descriptions[0].processId);
  const names = found.high.map(process => {
    const id = process.descriptions[0].processId;
    return id && ids.filter(other => other === id).length === 1 ? id : process.name;
  });
  return <div className="rounded-md border border-status-soll-border bg-status-soll-bg p-3 text-sm text-status-soll-text">
    <p className="font-semibold">Start weicht von der Empfehlung ab</p>
    <p className="mt-1 wrap-anywhere">
      {found.start.name} ist normal bewertet; {new Intl.ListFormat('de').format(names)} {names.length === 1 ? 'hat' : 'haben'} ein hohes Schutzziel. Welcher Prozess der wichtigste ist, entscheidet die Institutionsleitung; die Begründung der Freigabe nennt den Grund.
    </p>
  </div>;
}

/** Vorlage im Freigabedialog: Empfehlung, Hinweis und die zu bindende Reihenfolge. */
export function PresentedOrder({ order }: Readonly<{ order: ProcessOrder }>) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const id = useId();
  const label = 'Vorgelegte Reihenfolge';
  return <>
    <StartRecommendation />
    <StartDeviation order={order} />
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="font-semibold">{label}</h3>
      {desktop ? <ProcessTable order={order} label={label} presented /> : <ol aria-label={label} className="divide-y divide-[var(--color-border-subtle)] rounded-md border border-[var(--color-border-default)]">
        {order.processes.map(process => <li key={process.uuid} className="space-y-1 px-3 py-2">
          <p className="font-semibold wrap-anywhere"><span className="tabular-nums">{priorityText(process) || '–'}</span> · {process.name}</p>
          <p className={`${MUTED} wrap-anywhere`}>{verbundText(process)}</p>
          <GoalGrid process={process} />
        </li>)}
      </ol>}
    </section>
  </>;
}
