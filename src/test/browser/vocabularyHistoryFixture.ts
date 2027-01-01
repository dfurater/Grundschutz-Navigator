import { buildVocabularyRegistry } from '@/domain/vocabulary';
import { createA11yCatalogState } from './a11yCatalogState';

/** Lange Begriffsliste, in der die Einträge `2` und `3` weit unterhalb des ersten Bildschirms stehen. */
export const VOCABULARY_PATH = '/vokabular/documentation-namespaces-effort-level';
const LEADING_ENTRIES = 30;

const row = (value: string, definition: string) => ({
  value, definition, columns: { Aufwand: value, Definition: definition },
});
const fillers = (prefix: string) => Array.from({ length: LEADING_ENTRIES }, (_, index) => row(`${prefix}${index}`, 'Fülltext.'));

export const createVocabularyCatalogState = () => ({
  ...createA11yCatalogState(),
  vocabularyRegistry: buildVocabularyRegistry({
    sourceCommitSha: 'snapshot-123',
    namespaces: [{
      source: {
        namespace: 'https://example.com/namespaces/effort_level.csv',
        repository: 'https://example.com/repo',
        path: 'documentation/namespaces/effort_level.csv',
        fileName: 'effort_level.csv',
        routeId: 'documentation-namespaces-effort-level',
        gitBlobSha: 'blob-effort',
      },
      columnOrder: ['Aufwand', 'Definition'],
      valueColumn: 'Aufwand',
      definitionColumn: 'Definition',
      entries: [
        ...fillers('vor-'),
        row('2', `Umsetzung innerhalb einer Woche. ${'Weitere Erläuterung. '.repeat(40)}`),
        row('3', `Erfordert mehrere Wochen. ${'Weitere Erläuterung. '.repeat(40)}`),
        ...fillers('nach-'),
      ],
    }],
  }),
});
