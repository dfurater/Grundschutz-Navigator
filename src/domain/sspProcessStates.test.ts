import { describe, expect, it } from 'vitest';
import type { JsonObject } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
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

  it('führt einen Prozess ohne UUID unter seinem Pfad und nie als freigegeben', async () => {
    const { source, process } = fixture();
    delete process.uuid;
    const [state] = await readSspProcesses(source);
    expect(state.uuid).toMatch(/components/);
    expect(state).toMatchObject({ title: 'ohne Titel', owner: undefined, approval: { state: 'invalid' } });
  });

  it('lässt eine nicht auflösbare Verantwortung offen, statt die Lesung abzubrechen', async () => {
    const { source, process } = fixture();
    process['responsible-roles'] = [{ 'role-id': 'process-owner', 'party-uuids': ['aaaaaaaa-0000-4000-8000-00000000ffff'] }];
    const [state] = await readSspProcesses(source);
    expect(state).toMatchObject({ uuid: process.uuid, title: process.title });
    expect(state.owner).toBeUndefined();
  });
});
