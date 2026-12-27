import { isJsonObject, readArray, readString, type JsonObject } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
import { deriveProcessApproval, processActionChain, uuidCounts, type ProcessApprovalState } from '@/domain/sspProcessApproval';
import { processOwnerReferences, processProps } from '@/domain/sspProcessProjection';
import { deriveSspProcessProtection, type SspProcessProtection } from '@/domain/sspProcessProtection';

export interface ProcessDecisionView {
  readonly date: string;
  readonly partyUuids: readonly string[];
  readonly parties: readonly string[];
  readonly remarks: string;
  readonly hash?: string;
}

export interface ProcessApprovalView {
  readonly state: ProcessApprovalState;
  /** Zuletzt gebundene Aktion: Freigabe oder Rücknahme. */
  readonly last?: ProcessDecisionView;
  /** Freigabe, die eine Rücknahme nennen würde. */
  readonly withdrawable?: ProcessDecisionView;
  /** Gebundener Hash der Freigabe, die die letzte Rücknahme nennt. */
  readonly withdrawnHash?: string;
}

export interface SspProcessState extends Pick<SspProcessProtection['processes'][number], 'context' | 'cia'> {
  readonly uuid: string;
  readonly title: string;
  readonly owner?: string;
  readonly approval: ProcessApprovalView;
}

function decisionView(source: unknown, action: JsonObject): ProcessDecisionView {
  const parties = readArray(readSspValue(source, ['metadata', 'parties'])).filter(isJsonObject);
  const partyUuids = readArray(action['responsible-parties']).filter(isJsonObject)
    .flatMap(assignment => readArray(assignment['party-uuids']))
    .filter((uuid): uuid is string => typeof uuid === 'string');
  return {
    date: readString(action.date) ?? '',
    partyUuids,
    parties: partyUuids.map(uuid => readString(parties.find(party => readString(party.uuid)?.toLowerCase() === uuid.toLowerCase())?.name) ?? uuid),
    remarks: readString(action.remarks) ?? '',
    hash: readString(processProps(action, 'process-cia-content-hash')[0]?.value),
  };
}

function withdrawnHash(source: unknown, withdrawal: JsonObject): string | undefined {
  const uuid = readString(processProps(withdrawal, 'process-cia-withdraws')[0]?.value)?.toLowerCase();
  const approval = readArray(readSspValue(source, ['metadata', 'actions'])).filter(isJsonObject).find(action => readString(action.uuid)?.toLowerCase() === uuid);
  return approval && readString(processProps(approval, 'process-cia-content-hash')[0]?.value);
}

export async function readProcessApproval(source: unknown, processUuid: string, counts?: ReadonlyMap<string, number>): Promise<ProcessApprovalView> {
  const { state } = await deriveProcessApproval(source, processUuid, counts);
  if (state === 'missing' || state === 'invalid') return { state };
  const chain = processActionChain(source, processUuid, counts);
  return {
    state,
    last: chain.action && decisionView(source, chain.action),
    withdrawable: chain.withdrawable && decisionView(source, chain.withdrawable),
    withdrawnHash: chain.action?.type === 'withdrawn' ? withdrawnHash(source, chain.action) : undefined,
  };
}

function ownerText(source: unknown, component: unknown): string | undefined {
  if (!isJsonObject(component)) return undefined;
  try {
    const { roles, parties } = processOwnerReferences(source, component);
    return [...roles.map(role => readString(role.title)), ...parties.map(party => readString(party.name))].filter(Boolean).join(' · ') || undefined;
  } catch { return undefined; }
}

/** Schutzbedarf und Freigabestand je Geschäftsprozess aus dem gespeicherten SSP. */
export async function readSspProcesses(source: unknown): Promise<readonly SspProcessState[]> {
  const components = readArray(readSspValue(source, ['system-implementation', 'components']));
  const counts = uuidCounts(source);
  const states: SspProcessState[] = [];
  // Nacheinander: Jede Freigabe baut eine eigene Hash-Projektion auf; gleichzeitig lägen alle im Speicher.
  for (const { uuid, path, context, cia } of deriveSspProcessProtection(source).processes) {
    // Der Pfad trifft auch bei fehlender oder doppelter UUID genau diesen Prozess.
    const row = components[Number(path.slice(path.lastIndexOf('/') + 1))];
    const component = isJsonObject(row) ? row : undefined;
    const unique = uuid !== undefined && counts.get(uuid.toLowerCase()) === 1;
    states.push({
      uuid: unique ? uuid : path, title: readString(component?.title) ?? 'ohne Titel', owner: ownerText(source, component), context, cia,
      approval: uuid ? await readProcessApproval(source, uuid, counts) : { state: 'invalid' },
    });
  }
  return states;
}
