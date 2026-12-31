import { afterEach, expect, it, vi } from 'vitest';
import { runScenario } from './measure-workspace-backup.mjs';

const previous = process.exitCode;
afterEach(() => { process.exitCode = previous; });

it.each([[29_999, 199, 1, 1], [30_000, 199, 0, 1], [1, 200, 1, 0]])('wertet %i ms Prüfung und %i ms Pause strikt aus', async (checkMs, mainMs, checkOk, mainOk) => {
  const row = { heapOk: 1, equal: 0 };
  await runScenario(row, async () => ({ equal: 1, checkMs, mainMs }));
  expect(row).toMatchObject({ checkOk, mainOk });
  expect(process.exitCode).toBe(checkOk && mainOk ? previous : 1);
});

it('bewertet einen Browserabbruch ohne Übernahme von Fehlertext als Fehlschlag', async () => {
  const row = { heapOk: 1, equal: 0 };
  await runScenario(row, vi.fn().mockRejectedValue(new Error('PRIVATE_SENTINEL')));
  expect(row).toMatchObject({ errorCode: 1, checkOk: 0, mainOk: 0 });
  expect(JSON.stringify(row)).not.toContain('PRIVATE_SENTINEL');
  expect(process.exitCode).toBe(1);
});

it.each([['TimeoutError', 10], ['PRIVATE_SENTINEL', 1]] as const)('klassifiziert %s ohne Freitext', async (name, errorCode) => {
  const row = { heapOk: 1, equal: 0 };
  await runScenario(row, vi.fn().mockRejectedValue({ name }));
  expect(row).toMatchObject({ errorCode, checkOk: 0, mainOk: 0 });
  expect(JSON.stringify(row)).not.toContain(name);
});
