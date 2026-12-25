import type { JsonObject } from '@/domain/jsonGuards';
import { PROJECT_PROPS_NAMESPACE as ns } from '@/domain/projectProps';
import { readSspValue } from '@/domain/sspAuthoring';
import { appendProcessDecision } from '@/domain/sspProcessApproval';
import { processContentHash } from '@/domain/sspProcessProjection';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';

export interface OrderProcess {
  readonly uuid: string;
  readonly id: string;
  readonly title: string;
  readonly priority?: number;
  readonly integrity?: 'normal' | 'hoch';
  readonly approved?: boolean;
}

const partyUuids = ['aaaaaaaa-0000-4000-8000-000000000005'];

/** Synthetisches SSP nach F1 mit den genannten Prozessen; jede Einzelfreigabe außer bei `approved: false`. */
export async function orderSsp(rootUuid: string, processes: readonly OrderProcess[]): Promise<Record<string, unknown>> {
  let source: unknown = makeProcessCiaSsp('1.2.2');
  (source as { 'system-security-plan': JsonObject })['system-security-plan'].uuid = rootUuid;
  delete (readSspValue(source, ['metadata']) as JsonObject).actions;
  const implementation = readSspValue(source, ['system-implementation']) as JsonObject;
  const [template, application] = implementation.components as JsonObject[];
  implementation.components = [...processes.map(process => {
    const component: JsonObject = { ...structuredClone(template), uuid: process.uuid, title: process.title };
    component.props = (component.props as JsonObject[]).filter(prop => prop.name !== 'process-priority').map(prop => {
      if (prop.name === 'process-id') return { ...prop, value: process.id };
      return prop.name === 'process-protection-integrity' ? { ...prop, value: process.integrity ?? 'hoch' } : prop;
    });
    if (process.priority !== undefined) (component.props as JsonObject[]).push({ ns, name: 'process-priority', value: String(process.priority) });
    return component;
  }), application];
  for (const process of processes.filter(row => row.approved !== false)) {
    const hash = await processContentHash(source, process.uuid, [{ 'role-id': 'institution-management', 'party-uuids': partyUuids }]);
    source = appendProcessDecision(source, {
      processUuid: process.uuid, type: 'approved', uuid: crypto.randomUUID(), date: '2026-11-08T12:00:00Z', partyUuids, remarks: 'Erklärte Leitungsentscheidung',
    }, hash);
  }
  return source as Record<string, unknown>;
}
