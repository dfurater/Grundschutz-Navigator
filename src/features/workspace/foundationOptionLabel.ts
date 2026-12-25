const OPTIONS: Readonly<Record<string, string>> = {
  internal: 'Intern', external: 'Extern', legal: 'Gesetzlich', regulatory: 'Regulatorisch', contractual: 'Vertraglich',
};

/** Anlässe einer Leitungsvorgabe nach BSI-Standard 300-1 § 2.10; `other` ist ein weiterer benannter ISMS-Gegenstand. */
const PURPOSES: Readonly<Record<string, string>> = {
  scope: 'Anwendungsbereich', 'process-protection': 'Schutzbedarf eines Geschäftsprozesses', 'process-order': 'Reihenfolge der Prozesse',
  resources: 'Ressourcen', policy: 'Leitlinie', other: 'Weiterer ISMS-Gegenstand',
};

export function foundationOptionLabel(key: string, value: string): string {
  if (key === 'purpose') return Object.hasOwn(PURPOSES, value) ? PURPOSES[value] : value;
  if (key !== 'side' && key !== 'kind') return value;
  if (key === 'kind' && value === 'internal') return 'Internes Regelwerk';
  return Object.hasOwn(OPTIONS, value) ? OPTIONS[value] : value;
}
