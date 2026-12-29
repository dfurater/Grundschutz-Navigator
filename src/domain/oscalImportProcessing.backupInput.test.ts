import { describe, expect, it } from 'vitest';
import { isCutOffWorkspaceBackupInput } from './oscalImportProcessing';

const cutOff = (text: string) => isCutOffWorkspaceBackupInput(new TextEncoder().encode(text));

describe('isCutOffWorkspaceBackupInput', () => {
  it('erkennt jedes vorzeitige Ende eines gültigen Texts, auch innerhalb eines Zeichens', () => {
    const bytes = new TextEncoder().encode(String.raw`{"a\"ü":[-1.5e+2, true, null, false, {}, [], "ü\n\u12aF"], "b":0}`);
    for (let length = 1; length < bytes.length; length++) {
      expect(isCutOffWorkspaceBackupInput(bytes.subarray(0, length)), `Länge ${length}`).toBe(true);
    }
    expect(isCutOffWorkspaceBackupInput(bytes)).toBe(false);
  });

  it.each([
    '{"a"{', '{"a":[1}', '{"a":tru_', '{"a":-x', '{"a":1.x', '{12', '{"a":1,}', '[1]]', '{"a":x',
    String.raw`{"a\x`, String.raw`{"a\u12g`, '{"a\t', '{"a":1,"a":',
    '{"a":\u000b', '{"a":\u00a01',
  ])('wertet %j als Beschädigung', text => {
    expect(cutOff(text)).toBe(false);
  });

  it.each(['{"a":', '{"a":1', '{', '{"a\\', '{"a":1}'])('wertet ein angeschnittenes Zeichen nach %j als Beschädigung', text => {
    expect(isCutOffWorkspaceBackupInput(new Uint8Array([...new TextEncoder().encode(text), 0xc2]))).toBe(false);
  });

  it('wertet ungültiges UTF-8 vor dem Ende als Beschädigung', () => {
    expect(isCutOffWorkspaceBackupInput(new Uint8Array([0x7b, 0x22, 0xff, 0x22]))).toBe(false);
  });
});
