import { Link } from 'react-router';
import { buildVerbundUrl } from '@/app/routes';
import type { ProcessDraft } from '@/domain/sspProcessEditing';
import { priorityFindings } from '@/domain/sspProcessOrder';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { StartRecommendation } from '@/features/workspace/StartRecommendation';
import { ProcessText, StatusChip, validPriority } from '@/features/workspace/ssp/SspProcessFields';
import type { Identities } from '@/features/workspace/ssp/SspProcessIdentityView';

const BOX = 'rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-subtle)] p-3 text-sm';

function Findings({ uuid, localId, identities, priority }: Readonly<{ uuid: string; localId: string; identities: NonNullable<Identities>; priority: string }>) {
  const { shared, deviating } = priorityFindings(identities, uuid, localId, priority);
  return <>
    {shared.length > 0 && <div className={BOX}>
      <p className="font-semibold">Gleiche Priorität in anderem Prozess</p>
      <p>{shared.join(', ')} {shared.length === 1 ? 'trägt' : 'tragen'} ebenfalls Priorität {priority}. Das ergibt im Anwendungsbereich den Zustand „Konflikt“, bis die Prioritäten verschieden sind.</p>
    </div>}
    {deviating.length > 0 && <div className={BOX}>
      <p className="font-semibold">Abweichende Priorität in anderer Beschreibung</p>
      <p>{deviating.map(row => `${row.verbundName}: ${row.priority || 'keine Priorität'}`).join(', ')}. Jede Beschreibung desselben Prozesses trägt denselben Wert.</p>
    </div>}
  </>;
}

/** Priorität eines Geschäftsprozesses in der Reihenfolge des Anwendungsbereichs (GSPP-686, Ansichten 1 und 4). */
export function SspProcessPriority({ draft, update, uuid, localId, identities, unassignedVerbund }: Readonly<{
  draft: ProcessDraft;
  update: (draft: ProcessDraft) => void;
  uuid?: string;
  localId: string;
  identities: Identities;
  /** Gesetzt, wenn der Verbund keinem Anwendungsbereich zugeordnet ist. */
  unassignedVerbund?: string;
}>) {
  const priority = draft.priority.trim();
  const valid = validPriority(priority);
  const process = draft.id.trim() || draft.title.trim() || 'diesem Prozess';
  return <fieldset className="space-y-3">
    <legend className="mb-2 text-sm font-semibold">Reihenfolge der Abarbeitung</legend>
    <div className="grid items-start gap-3 desktop:grid-cols-2">
      <ProcessText label="Priorität" mono value={draft.priority} onChange={value => update({ ...draft, priority: value })}
        error={valid ? undefined : 'Ganze Zahl von 1 bis 9007199254740991 ohne führende Null eingeben.'}
        hint="Ganze Zahl ab 1. Lücken sind zulässig. 1 bezeichnet den Startprozess, den die Institutionsleitung gewählt hat." />
      <StartRecommendation />
    </div>
    {uuid && identities && valid && <Findings uuid={uuid} localId={localId} identities={identities} priority={priority} />}
    {unassignedVerbund && <div className={BOX}>
      <p className="flex flex-wrap items-center gap-2 font-semibold">Keine Reihenfolge ohne Anwendungsbereich <StatusChip text="Keine Achse" tone="neutral" />
        <Link to={buildVerbundUrl(unassignedVerbund)} className={`inline-flex min-h-touch items-center rounded font-medium catalog-link-color desktop:min-h-0 ${FOCUS_RING}`}>Zuordnen…</Link></p>
      <p>Dieser Verbund ist keinem Anwendungsbereich zugeordnet.{priority && valid && ` Die Priorität ${priority} von ${process} bildet deshalb keine Reihenfolge.`}</p>
    </div>}
  </fieldset>;
}
