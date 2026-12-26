import { describe, expect, it } from 'vitest';
import type { JsonObject } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
import { appendProcessDecision } from '@/domain/sspProcessApproval';
import { readSspProcesses } from '@/domain/sspProcessStates';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';

function fixture() {
  const source = makeProcessCiaSsp('1.2.2');
  const components = readSspValue(source, ['system-implementation', 'components']) as JsonObject[];
  return { source, process: components.find(row => row.type === 'business-process')! };
}

describe('Prozessstände eines SSP', () => {
  it('liest Titel, Verantwortung, Schutzbedarf und die letzte Entscheidung', async () => {
    const { source, process } = fixture();
    expect(await readSspProcesses(source)).toEqual([expect.objectContaining({
      uuid: process.uuid, title: process.title, owner: expect.stringContaining('Fachliche Prozessverantwortung'), context: 'context-complete', cia: 'complete',
      approval: expect.objectContaining({ state: 'current', last: expect.objectContaining({ parties: ['Synthetische Institutionsleitung'] }) }),
    })]);
  });

  it('führt einen Prozess ohne UUID unter seinem Pfad mit lesbaren Angaben und nie als freigegeben', async () => {
    const { source, process } = fixture();
    delete process.uuid;
    const [state] = await readSspProcesses(source);
    expect(state.uuid).toMatch(/components/);
    expect(state).toMatchObject({ title: process.title, owner: expect.stringContaining('Fachliche Prozessverantwortung'), approval: { state: 'invalid' } });
  });

  it('hält Prozesse mit gleicher UUID auseinander', async () => {
    const { source, process } = fixture();
    (readSspValue(source, ['system-implementation', 'components']) as JsonObject[]).push({ ...structuredClone(process), title: 'Zweiter Prozess' });
    const states = await readSspProcesses(source);
    expect(states.map(state => [state.title, state.approval.state])).toEqual([[process.title, 'invalid'], ['Zweiter Prozess', 'invalid']]);
    expect(new Set(states.map(state => state.uuid)).size).toBe(2);
  });

  it('nennt zu einer Rücknahme den Stand der zurückgenommenen Freigabe', async () => {
    const { source, process } = fixture();
    const [before] = await readSspProcesses(source);
    const withdrawn = appendProcessDecision(source, {
      processUuid: process.uuid as string, uuid: 'cccccccc-0000-4000-8000-000000000006', type: 'withdrawn', date: '2026-11-09T10:00:00Z', remarks: 'Neue Bewertung', partyUuids: ['aaaaaaaa-0000-4000-8000-000000000005'],
    });
    const [after] = await readSspProcesses(withdrawn);
    expect(before.approval.last?.hash).toBeTruthy();
    expect(before.approval.withdrawnHash).toBeUndefined();
    expect(after.approval).toMatchObject({ state: 'withdrawn', withdrawnHash: before.approval.last?.hash });
    expect(after.approval.last?.hash).toBeUndefined();
  });

  it('lässt eine nicht auflösbare Verantwortung offen, statt die Lesung abzubrechen', async () => {
    const { source, process } = fixture();
    process['responsible-roles'] = [{ 'role-id': 'process-owner', 'party-uuids': ['aaaaaaaa-0000-4000-8000-00000000ffff'] }];
    const [state] = await readSspProcesses(source);
    expect(state).toMatchObject({ uuid: process.uuid, title: process.title });
    expect(state.owner).toBeUndefined();
  });
});
