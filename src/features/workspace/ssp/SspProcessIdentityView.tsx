import type { ProcessIdentity } from '@/domain/sspProcessIdentity';
import type { ProcessProtection } from '@/domain/sspProcessProtection';
import { objectivesLabel } from '@/features/workspace/ssp/SspProcessAdoptDialog';
import { StatusChip } from '@/features/workspace/ssp/SspProcessFields';

export type Identities = ReadonlyMap<string, ProcessIdentity> | undefined;

export function identityOf(identities: Identities, process: ProcessProtection): ProcessIdentity | undefined {
  return process.uuid ? identities?.get(process.uuid.toLowerCase()) : undefined;
}

function multiText(identity: ProcessIdentity): string {
  const verbunde = new Set(identity.descriptions.map(description => description.verbundId)).size;
  const count = new Set(identity.descriptions.map(description => description.localId)).size;
  return verbunde === count ? `In ${count} Verbünden beschrieben` : `In ${count} SSPs beschrieben`;
}

export function IdentityChips({ identity }: Readonly<{ identity?: ProcessIdentity }>) {
  if (!identity) return null;
  const main = {
    'identity-conflict': { text: 'Identitätskonflikt', tone: 'error' },
    multi: { text: multiText(identity), tone: 'complete' },
    single: { text: 'Einzeln beschrieben', tone: 'neutral' },
  }[identity.state] as { text: string; tone: 'error' | 'complete' | 'neutral' };
  return <>
    {!(identity.state === 'single' && identity.possibleDuplicate) && <StatusChip text={main.text} tone={main.tone} />}
    {identity.possibleDuplicate && <StatusChip text="Mögliche Dublette" tone="open" />}
  </>;
}

const CONFLICT_CHIPS = {
  'duplicate-uuid': 'UUID in einem SSP mehrfach vergeben',
  'process-id': 'gleiche UUID, abweichende Prozess-ID',
  objectives: 'gleiche UUID, abweichende Schutzziele',
} as const;

function conflictText(identity: ProcessIdentity): string {
  if (identity.conflict === 'duplicate-uuid') {
    const names = [...new Set<string>(identity.descriptions.filter(description => description.duplicated).map(description => description.verbundName))];
    return `In ${names.join(', ')} tragen mehrere Geschäftsprozesse oder Anwendungen dieselbe UUID. Bitte dort eine eindeutige UUID vergeben; die Anwendung wählt keinen der Einträge aus.`;
  }
  if (identity.conflict === 'process-id') {
    const rows = identity.descriptions.map(description => `${description.verbundName} führt ${description.processId || 'keine Prozess-ID'}`);
    return `${rows.join(', ')}. Bitte die Kennung in einem der Verbünde angleichen; die Anwendung verschmilzt nichts.`;
  }
  const rows = identity.descriptions.map(description => `${description.verbundName}: ${objectivesLabel(description)}`);
  return `${rows.join('; ')}. Bitte die Schutzziele in einem der Verbünde angleichen; die Anwendung verschmilzt nichts.`;
}

export function IdentityBlock({ identity }: Readonly<{ identity?: ProcessIdentity }>) {
  if (!identity || (identity.state === 'single' && !identity.possibleDuplicate)) return null;
  return <div className="space-y-2">
    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">Identität im Anwendungsbereich</p>
    {identity.state === 'identity-conflict' && <div className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-surface)] p-3 text-sm text-[var(--color-danger-text)]">
      <p className="flex flex-wrap items-center gap-2 font-semibold">Identitätskonflikt
        <StatusChip text={CONFLICT_CHIPS[identity.conflict ?? 'objectives']} tone="error" /></p>
      <p>{conflictText(identity)}</p>
    </div>}
    {identity.state === 'multi' && <p className="flex flex-wrap items-center gap-2 text-sm"><StatusChip text={multiText(identity)} tone="complete" />{[...new Map<string, string>(identity.descriptions.map(description => [description.verbundId, description.verbundName])).values()].join(', ')}</p>}
    {identity.possibleDuplicate && <p className="text-sm">Mögliche Dublette: Ein anderer Prozess im Anwendungsbereich trägt dieselbe Prozess-ID oder denselben Namen.</p>}
  </div>;
}
