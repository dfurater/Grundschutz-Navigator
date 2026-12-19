import { describe, it, expect } from 'vitest';
import {
  parseCatalog,
  parseControl,
  parseTopic,
  parsePractice,
  parseMetadata,
  getPropValue,
  findPart,
  buildParamMap,
  resolveParams,
  parseTags,
  toSecurityLevel,
  toEffortLevel,
  toSecurityTargetRelevance,
  toModalverb,
} from './oscalAdapter';
import { SECURITY_TARGETS_NAMESPACE_URL } from '@/domain/vocabularyNamespaces';
import { parseCatalogDocument } from './oscalDocument';
import { projectResolvedControlLinks } from '@/domain/catalogReferenceProjection';
import type {
  RawOscalControl,
  RawOscalGroup,
  RawOscalCatalog,
} from '@/domain/models';
import type { RawOscalCatalogDocument } from '@/domain/oscalRootDocument';

/* ------------------------------------------------------------------ */
/*  Test Fixtures                                                      */
/* ------------------------------------------------------------------ */

function makeControl(overrides: Partial<RawOscalControl> = {}): RawOscalControl {
  return {
    id: 'GC.1.1',
    class: 'BSI-Methodik-Grundschutz-plus-plus',
    title: 'Errichtung und Aufrechterhaltung eines ISMS',
    params: [
      {
        id: 'gc.1.1-prm1',
        props: [{ name: 'alt-identifier', value: 'uuid-1' }],
        label: 'BSI Grundschutz++',
        values: ['BSI Grundschutz++'],
      },
    ],
    props: [
      { name: 'alt-identifier', value: 'uuid-control-1' },
      {
        name: 'sec_level',
        ns: 'https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/documentation/namespaces/sicherheitsniveau.csv',
        value: 'normal-SdT',
      },
      {
        name: 'effort_level',
        ns: 'https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/documentation/namespaces/aufwand.csv',
        value: '3',
      },
      {
        name: 'tags',
        ns: 'https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/documentation/namespaces/tags.csv',
        value: 'BCM, Compliance Management',
      },
      {
        name: 'confidentiality',
        ns: SECURITY_TARGETS_NAMESPACE_URL,
        value: '2',
      },
      {
        name: 'integrity',
        ns: SECURITY_TARGETS_NAMESPACE_URL,
        value: '1',
      },
      {
        name: 'availability',
        ns: SECURITY_TARGETS_NAMESPACE_URL,
        value: '1',
      },
      {
        name: 'authenticity',
        ns: SECURITY_TARGETS_NAMESPACE_URL,
        value: '0',
      },
      {
        name: 'threats',
        ns: 'https://example.com/namespaces/basethreats.csv',
        value: ' G 0.18, , G 0.19 , G 0.99 ',
      },
    ],
    parts: [
      {
        id: 'GC.1.1_stm',
        name: 'statement',
        props: [
          { name: 'result', ns: '...', value: 'Verfahren und Regelungen' },
          { name: 'result_specification', ns: '...', value: 'nach einem Standard' },
          { name: 'action_word', ns: '...', value: 'verankern' },
          { name: 'modal_verb', ns: '...', value: 'MUSS' },
          { name: 'documentation', ns: '...', value: 'Dokument A' },
          { name: 'target_object_categories', ns: '...', value: 'Server, Client' },
        ],
        prose:
          'Governance MUSS Verfahren nach {{ insert: param, gc.1.1-prm1 }} verankern.',
      },
      {
        id: 'GC.1.1_gdn',
        name: 'guidance',
        prose: 'Ein ISMS besteht aus Verfahren und Regelungen.',
      },
    ],
    links: [
      { href: '#GC.2.2', rel: 'related' },
      { href: '#GC.3.1', rel: 'required' },
    ],
    ...overrides,
  };
}

function makeGroup(overrides: Partial<RawOscalGroup> = {}): RawOscalGroup {
  return {
    id: 'GC.1',
    title: 'Grundlagen',
    props: [
      { name: 'label', value: '1' },
      { name: 'alt-identifier', value: 'uuid-topic-1' },
    ],
    controls: [makeControl()],
    ...overrides,
  };
}

function makePracticeGroup(overrides: Partial<RawOscalGroup> = {}): RawOscalGroup {
  return {
    id: 'GC',
    title: 'Governance und Compliance',
    props: [
      { name: 'label', value: 'GC' },
      { name: 'alt-identifier', value: 'uuid-practice-1' },
    ],
    groups: [makeGroup()],
    ...overrides,
  };
}

function makeCatalog(): RawOscalCatalogDocument {
  return {
    catalog: {
      uuid: 'test-uuid-1234',
      metadata: {
        title: 'Anwenderkatalog Grundschutz++',
        'last-modified': '2026-03-05T08:08:21Z',
        version: '2026-03-05',
        'oscal-version': '1.1.3',
        props: [
          { name: 'resolution-tool', value: 'Grundschutz++ Navigator', ns: 'https://example.com/namespaces/tool' },
          { name: 'keywords', value: 'BSI, Grundschutz++' },
        ],
        links: [
          {
            href: '#resource-uuid',
            rel: 'reference',
            text: 'BSI IT-Grundschutz Edition 2023',
          },
        ],
        roles: [
          { id: 'creator', title: 'Ersteller' },
        ],
        remarks: 'Test remarks',
        parties: [
          {
            uuid: 'party-uuid',
            type: 'organization',
            name: 'BSI',
            'email-addresses': ['test@bsi.bund.de'],
          },
        ],
        'responsible-parties': [
          {
            'role-id': 'creator',
            'party-uuids': ['party-uuid'],
          },
        ],
      },
      groups: [makePracticeGroup()],
      'back-matter': {
        resources: [
          {
            uuid: 'resource-uuid',
            title: 'BSI IT-Grundschutz Edition 2023',
            rlinks: [
              {
                href: 'https://example.com/grundschutz-edition-2023.pdf',
                hashes: [
                  { algorithm: 'sha-256', value: 'abc123' },
                ],
              },
            ],
          },
        ],
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Helper Tests                                                       */
/* ------------------------------------------------------------------ */

describe('getPropValue', () => {
  it('returns the value for a matching prop name', () => {
    const props = [
      { name: 'sec_level', value: 'normal-SdT' },
      { name: 'effort_level', value: '3' },
    ];
    expect(getPropValue(props, 'sec_level')).toBe('normal-SdT');
  });

  it('returns undefined for missing prop', () => {
    expect(getPropValue([{ name: 'a', value: 'b' }], 'missing')).toBeUndefined();
  });

  it('returns undefined for undefined input', () => {
    expect(getPropValue(undefined, 'any')).toBeUndefined();
  });
});

describe('findPart', () => {
  it('finds a part by name', () => {
    const parts = [
      { name: 'statement', prose: 'stmt' },
      { name: 'guidance', prose: 'gdn' },
    ];
    expect(findPart(parts, 'guidance')?.prose).toBe('gdn');
  });

  it('returns undefined for missing part', () => {
    expect(findPart([{ name: 'statement', prose: 'x' }], 'guidance')).toBeUndefined();
  });
});

describe('buildParamMap', () => {
  it('liefert ParamMeta mit hasValue-Unterscheidung (GSPP-303 T1)', () => {
    expect(buildParamMap([{ id: 'a', values: ['Wert'] }])).toEqual({ a: { value: 'Wert', hasValue: true } });
    expect(buildParamMap([{ id: 'b', label: 'Frist' }])).toEqual({ b: { value: 'Frist', hasValue: false } });
  });

  it('maps param ID to first value', () => {
    const params = [
      { id: 'prm1', values: ['BSI Grundschutz++'] },
      { id: 'prm2', label: 'Fallback Label', values: ['Actual Value'] },
    ];
    const map = buildParamMap(params);
    expect(map['prm1']).toEqual({ value: 'BSI Grundschutz++', hasValue: true });
    expect(map['prm2']).toEqual({ value: 'Actual Value', hasValue: true });
  });

  it('falls back to label when no values', () => {
    const params = [{ id: 'prm1', label: 'Label Only' }];
    expect(buildParamMap(params)['prm1']).toEqual({ value: 'Label Only', hasValue: false });
  });

  it('uses empty string when no values or label', () => {
    const params = [{ id: 'prm1' }];
    expect(buildParamMap(params)['prm1']).toEqual({ value: '', hasValue: false });
  });

  it('returns empty object for undefined', () => {
    expect(buildParamMap(undefined)).toEqual({});
  });
});

describe('resolveParams', () => {
  it('replaces param insertions with values', () => {
    const result = resolveParams(
      'MUSS Verfahren nach {{ insert: param, gc.1.1-prm1 }} verankern.',
      { 'gc.1.1-prm1': 'BSI Grundschutz++' },
    );
    expect(result).toBe('MUSS Verfahren nach BSI Grundschutz++ verankern.');
  });

  it('handles multiple param insertions', () => {
    const result = resolveParams(
      '{{ insert: param, a }} und {{ insert: param, b }}',
      { a: 'Wert A', b: 'Wert B' },
    );
    expect(result).toBe('Wert A und Wert B');
  });

  it('replaces unknown params with [paramId]', () => {
    const result = resolveParams('{{ insert: param, unknown-prm }}', {});
    expect(result).toBe('[unknown-prm]');
  });

  it('treats inherited object keys such as toString as unknown params', () => {
    expect(resolveParams('A {{ insert: param, toString }} B', {})).toBe('A [toString] B');
  });

  it('handles varying whitespace in template', () => {
    const result = resolveParams(
      '{{insert:param,tight}}',
      { tight: 'value' },
    );
    expect(result).toBe('value');
  });

  it('strips BSI inline choice brackets that are not OSCAL param insertions', () => {
    const result = resolveParams(
      'ein {{Reaktiv-, Aufbau- oder Standard-}}BCMS nach {{einem anerkannten BCM-Standard}}',
      {},
    );
    expect(result).toBe('ein Reaktiv-, Aufbau- oder Standard-BCMS nach einem anerkannten BCM-Standard');
  });

  it('leaves empty choice brackets {{}} untouched (S8786-linearized pattern)', () => {
    // Der linearisierte Ausdruck verlangt nichtleeren Inhalt zwischen den
    // Klammern; leere Klammern kommen in der BSI-Notation nicht vor und
    // bleiben bewusst unverändert stehen.
    expect(resolveParams('vorher {{}} nachher', {})).toBe(
      'vorher {{}} nachher',
    );
  });

  it('resolves OSCAL params first, then strips remaining choice brackets', () => {
    const result = resolveParams(
      '{{ insert: param, prm1 }} und {{Auswahl}}',
      { prm1: 'Wert' },
    );
    expect(result).toBe('Wert und Auswahl');
  });

  it('preserves text without param insertions', () => {
    const text = 'No insertions here.';
    expect(resolveParams(text, {})).toBe(text);
  });
});

describe('parseTags', () => {
  it('splits comma-separated tags', () => {
    expect(parseTags('BCM, Compliance Management')).toEqual([
      'BCM',
      'Compliance Management',
    ]);
  });

  it('handles single tag', () => {
    expect(parseTags('BCM')).toEqual(['BCM']);
  });

  it('returns empty array for undefined', () => {
    expect(parseTags(undefined)).toEqual([]);
  });

  it('filters empty strings', () => {
    expect(parseTags('a, , b')).toEqual(['a', 'b']);
  });
});

describe('toSecurityLevel', () => {
  it('accepts valid values', () => {
    expect(toSecurityLevel('normal-SdT')).toBe('normal-SdT');
    expect(toSecurityLevel('erhöht')).toBe('erhöht');
  });

  it('returns undefined for invalid', () => {
    expect(toSecurityLevel('invalid')).toBeUndefined();
    expect(toSecurityLevel(undefined)).toBeUndefined();
  });
});

describe('toEffortLevel', () => {
  it('accepts 0–5', () => {
    for (const v of ['0', '1', '2', '3', '4', '5']) {
      expect(toEffortLevel(v)).toBe(v);
    }
  });

  it('rejects out-of-range', () => {
    expect(toEffortLevel('6')).toBeUndefined();
    expect(toEffortLevel('abc')).toBeUndefined();
    expect(toEffortLevel(undefined)).toBeUndefined();
  });
});

describe('toSecurityTargetRelevance', () => {
  it('accepts 0–2', () => {
    for (const value of ['0', '1', '2']) {
      expect(toSecurityTargetRelevance(value)).toBe(value);
    }
  });

  it('rejects invalid values', () => {
    expect(toSecurityTargetRelevance('3')).toBeUndefined();
    expect(toSecurityTargetRelevance('invalid')).toBeUndefined();
    expect(toSecurityTargetRelevance(undefined)).toBeUndefined();
  });
});

describe('toModalverb', () => {
  it('accepts MUSS, SOLLTE, KANN', () => {
    expect(toModalverb('MUSS')).toBe('MUSS');
    expect(toModalverb('SOLLTE')).toBe('SOLLTE');
    expect(toModalverb('KANN')).toBe('KANN');
  });

  it('rejects invalid', () => {
    expect(toModalverb('muss')).toBeUndefined();
    expect(toModalverb(undefined)).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/*  parseControl Tests                                                 */
/* ------------------------------------------------------------------ */

describe('parseControl', () => {
  it('parses basic fields', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.id).toBe('GC.1.1');
    expect(control.title).toBe('Errichtung und Aufrechterhaltung eines ISMS');
    expect(control.groupId).toBe('GC.1');
    expect(control.practiceId).toBe('GC');
  });

  it('übernimmt control.class unverändert und lässt es ohne Quelle leer', () => {
    expect(parseControl(makeControl(), 'GC.1', 'GC').controlClass)
      .toBe('BSI-Methodik-Grundschutz-plus-plus');
    expect(parseControl(makeControl({ class: undefined }), 'GC.1', 'GC').controlClass)
      .toBeUndefined();
  });

  it('extracts security and effort levels', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.securityLevel).toBe('normal-SdT');
    expect(control.effortLevel).toBe('3');
  });

  it('retains namespace provenance for controlled props', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.securityLevelProp).toEqual({
      name: 'sec_level',
      value: 'normal-SdT',
      ns: 'https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/documentation/namespaces/sicherheitsniveau.csv',
    });
    expect(control.effortLevelProp).toEqual({
      name: 'effort_level',
      value: '3',
      ns: 'https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/documentation/namespaces/aufwand.csv',
    });
    expect(control.modalverbProp).toEqual({
      name: 'modal_verb',
      value: 'MUSS',
      ns: '...',
    });
    expect(control.tagsProp).toEqual({
      name: 'tags',
      value: 'BCM, Compliance Management',
      ns: 'https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/documentation/namespaces/tags.csv',
    });
    expect(control.statementProps.handlungsworteProp).toEqual({
      name: 'action_word',
      value: 'verankern',
      ns: '...',
    });
    expect(control.statementProps.dokumentationProp).toEqual({
      name: 'documentation',
      value: 'Dokument A',
      ns: '...',
    });
    expect(control.statementProps.zielobjektKategorienProp).toEqual({
      name: 'target_object_categories',
      value: 'Server, Client',
      ns: '...',
    });
  });

  it('extracts modalverb from statement props', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.modalverb).toBe('MUSS');
  });

  it('parses tags from comma-separated prop', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.tags).toEqual(['BCM', 'Compliance Management']);
  });

  it('projects exact Taxonomy-L1 through Taxonomy-L4 props in level order with provenance', () => {
    const control = parseControl(makeControl({
      props: [
        { name: 'Taxonomy-L3', value: 'Netzkomponente' },
        {
          name: 'Taxonomy-L1',
          value: 'Infrastruktur',
          ns: 'https://example.com/taxonomy/wlan',
        },
        { name: 'taxonomy-l2', value: 'nicht übernehmen' },
        { name: 'Taxonomy-Mapping-Rationale', value: 'nicht als Ebene behandeln' },
        { name: 'Taxonomy-L2', value: 'Kommunikation' },
        { name: 'Taxonomy-L4', value: 'WLAN' },
      ],
    }), 'WLAN.1', 'WLAN');

    expect(control.taxonomy).toEqual([
      {
        name: 'Taxonomy-L1',
        value: 'Infrastruktur',
        ns: 'https://example.com/taxonomy/wlan',
      },
      { name: 'Taxonomy-L2', value: 'Kommunikation', ns: undefined },
      { name: 'Taxonomy-L3', value: 'Netzkomponente', ns: undefined },
      { name: 'Taxonomy-L4', value: 'WLAN', ns: undefined },
    ]);
  });

  it('parses security targets and threats while preserving prop provenance', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');

    expect(control.confidentiality).toBe('2');
    expect(control.integrity).toBe('1');
    expect(control.availability).toBe('1');
    expect(control.authenticity).toBe('0');
    expect(control.threats).toEqual(['G 0.18', 'G 0.19', 'G 0.99']);
    expect(control.confidentialityProp).toEqual({
      name: 'confidentiality',
      value: '2',
      ns: SECURITY_TARGETS_NAMESPACE_URL,
    });
    expect(control.threatsProp).toEqual({
      name: 'threats',
      value: ' G 0.18, , G 0.19 , G 0.99 ',
      ns: 'https://example.com/namespaces/basethreats.csv',
    });
  });

  it('resolves params in statement prose', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.statement).toBe(
      'Governance MUSS Verfahren nach BSI Grundschutz++ verankern.',
    );
    expect(control.statementRaw).toContain('{{ insert: param, gc.1.1-prm1 }}');
  });

  it('extracts guidance prose', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.guidance).toBe(
      'Ein ISMS besteht aus Verfahren und Regelungen.',
    );
  });

  it('extracts statement metadata props', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.statementProps.ergebnis).toBe('Verfahren und Regelungen');
    expect(control.statementProps.praezisierung).toBe('nach einem Standard');
    expect(control.statementProps.handlungsworte).toBe('verankern');
    expect(control.statementProps.dokumentation).toBe('Dokument A');
    expect(control.statementProps.zielobjektKategorien).toEqual(['Server', 'Client']);
  });

  it('leaves link target classification to the central resolver', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.links).toEqual([]);
  });

  it('builds param map', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.params['gc.1.1-prm1']).toEqual({ value: 'BSI Grundschutz++', hasValue: true });
  });

  it('löst Label-Fallback im statement auf und markiert hasValue false (GSPP-303 T1 Round-trip)', () => {
    const control = parseControl(
      makeControl({
        params: [{ id: 'x', label: 'Frist' }],
        parts: [
          { id: 'T_stm', name: 'statement', prose: 'Handeln Sie {{ insert: param, x }}.' },
        ],
      }),
      'GC.1',
      'GC',
    );
    expect(control.statement).toBe('Handeln Sie Frist.');
    expect(control.params['x']).toEqual({ value: 'Frist', hasValue: false });
  });

  it('handles control without optional fields', () => {
    const minimal: RawOscalControl = {
      id: 'MIN.1.1',
      title: 'Minimal Control',
    };
    const control = parseControl(minimal, 'MIN.1', 'MIN');
    expect(control.id).toBe('MIN.1.1');
    expect(control.securityLevel).toBeUndefined();
    expect(control.effortLevel).toBeUndefined();
    expect(control.modalverb).toBeUndefined();
    expect(control.tags).toEqual([]);
    expect(control.taxonomy).toEqual([]);
    expect(control.threats).toEqual([]);
    expect(control.statement).toBe('');
    expect(control.guidance).toBe('');
    expect(control.links).toEqual([]);
    expect(control.params).toEqual({});
    expect(control.statementProps.dokumentation).toBeUndefined();
    expect(control.statementProps.zielobjektKategorien).toEqual([]);
    expect(control.modalverbProp).toBeUndefined();
    expect(control.securityLevelProp).toBeUndefined();
    expect(control.effortLevelProp).toBeUndefined();
    expect(control.tagsProp).toBeUndefined();
    expect(control.confidentiality).toBeUndefined();
    expect(control.confidentialityProp).toBeUndefined();
    expect(control.integrity).toBeUndefined();
    expect(control.integrityProp).toBeUndefined();
    expect(control.availability).toBeUndefined();
    expect(control.availabilityProp).toBeUndefined();
    expect(control.authenticity).toBeUndefined();
    expect(control.authenticityProp).toBeUndefined();
    expect(control.threatsProp).toBeUndefined();
  });

  it('keeps invalid security target values as raw props without typing them', () => {
    const control = parseControl(makeControl({
      props: [
        { name: 'confidentiality', value: '3', ns: SECURITY_TARGETS_NAMESPACE_URL },
      ],
    }), 'GC.1', 'GC');

    expect(control.confidentiality).toBeUndefined();
    expect(control.confidentialityProp).toEqual({
      name: 'confidentiality',
      value: '3',
      ns: SECURITY_TARGETS_NAMESPACE_URL,
    });
    expect(control.threats).toEqual([]);
  });

  it('ignores a same-named security target prop from a foreign namespace', () => {
    const control = parseControl(makeControl({
      props: [
        {
          name: 'confidentiality',
          value: '2',
          ns: 'https://example.com/namespaces/security_targets.csv',
        },
      ],
    }), 'GC.1', 'GC');

    expect(control.confidentialityProp).toBeUndefined();
    expect(control.confidentiality).toBeUndefined();
  });

  it('ignores a security target prop without a namespace', () => {
    const control = parseControl(makeControl({
      props: [{ name: 'integrity', value: '1' }],
    }), 'GC.1', 'GC');

    expect(control.integrityProp).toBeUndefined();
    expect(control.integrity).toBeUndefined();
  });

  it('keeps two same-named props from different namespaces apart', () => {
    const control = parseControl(makeControl({
      props: [
        {
          name: 'availability',
          value: '2',
          ns: 'https://example.com/namespaces/security_targets.csv',
        },
        { name: 'availability', value: '1', ns: SECURITY_TARGETS_NAMESPACE_URL },
      ],
    }), 'GC.1', 'GC');

    // Der fremde Prop steht vorne und gewinnt einen reinen Namensvergleich;
    // maßgeblich ist der BSI-Schutzzielnamensraum, nicht die Dokumentreihenfolge.
    expect(control.availabilityProp).toEqual({
      name: 'availability',
      value: '1',
      ns: SECURITY_TARGETS_NAMESPACE_URL,
    });
    expect(control.availability).toBe('1');
  });

  it('projiziert einen Schutzziel-prop auf name, value und ns — wie jeden prop', () => {
    // Festgehalten, damit die Modellgrenze sichtbar bleibt: `PropValue` trägt
    // keine `uuid` und keine `remarks`, und das gilt projektweit, nicht nur
    // hier. Die Verlustfreiheit des Dokuments hängt nicht daran — sie läuft
    // über den No-op-Round-trip auf dem Rohdokument (ADR-2).
    const control = parseControl(makeControl({
      props: [
        {
          name: 'confidentiality',
          value: '2',
          ns: SECURITY_TARGETS_NAMESPACE_URL,
          uuid: '11111111-1111-4111-8111-111111111111',
          remarks: 'Anmerkung aus dem Quelldokument',
        },
      ],
    }), 'GC.1', 'GC');

    expect(control.confidentialityProp).toEqual({
      name: 'confidentiality',
      value: '2',
      ns: SECURITY_TARGETS_NAMESPACE_URL,
    });

    // Derselbe Zuschnitt bei einem prop, den dieser PR nicht anfasst.
    const referenz = parseControl(makeControl({
      props: [
        {
          name: 'sec_level',
          value: 'erhöht',
          ns: 'https://example.com/ns/sicherheitsniveau.csv',
          uuid: '22222222-2222-4222-8222-222222222222',
          remarks: 'Auch hier',
        },
      ],
    }), 'GC.1', 'GC');

    expect(referenz.securityLevelProp).toEqual({
      name: 'sec_level',
      value: 'erhöht',
      ns: 'https://example.com/ns/sicherheitsniveau.csv',
    });
  });

  it('ignores a canonical security target prop that carries a class or group', () => {
    const withClass = parseControl(makeControl({
      props: [
        {
          name: 'confidentiality',
          value: '2',
          ns: SECURITY_TARGETS_NAMESPACE_URL,
          class: 'draft',
        },
      ],
    }), 'GC.1', 'GC');
    const withGroup = parseControl(makeControl({
      props: [
        {
          name: 'integrity',
          value: '2',
          ns: SECURITY_TARGETS_NAMESPACE_URL,
          group: 'proposed',
        },
      ],
    }), 'GC.1', 'GC');

    expect(withClass.confidentialityProp).toBeUndefined();
    expect(withGroup.integrityProp).toBeUndefined();
  });

  it('extracts altIdentifier', () => {
    const control = parseControl(makeControl(), 'GC.1', 'GC');
    expect(control.altIdentifier).toBe('uuid-control-1');
  });
});

/* ------------------------------------------------------------------ */
/*  parseTopic Tests                                                   */
/* ------------------------------------------------------------------ */

describe('parseTopic', () => {
  it('parses topic fields', () => {
    const { topic } = parseTopic(makeGroup(), 'GC');
    expect(topic.id).toBe('GC.1');
    expect(topic.title).toBe('Grundlagen');
    expect(topic.label).toBe('1');
    expect(topic.practiceId).toBe('GC');
    expect(topic.altIdentifier).toBe('uuid-topic-1');
  });

  it('counts controls correctly', () => {
    const { topic, controls } = parseTopic(makeGroup(), 'GC');
    expect(topic.controlCount).toBe(1);
    expect(topic.controlIds).toEqual(['GC.1.1']);
    expect(controls).toHaveLength(1);
  });

  it('handles topic without controls', () => {
    const { topic, controls } = parseTopic(
      { id: 'X.1', title: 'Empty', props: [] },
      'X',
    );
    expect(topic.controlCount).toBe(0);
    expect(controls).toHaveLength(0);
  });

  it('falls back to id when label prop is missing', () => {
    const { topic } = parseTopic(
      { id: 'X.1', title: 'No Label', props: [] },
      'X',
    );
    expect(topic.label).toBe('X.1');
  });
});

/* ------------------------------------------------------------------ */
/*  parsePractice Tests                                                */
/* ------------------------------------------------------------------ */

describe('parsePractice', () => {
  it('parses practice fields', () => {
    const { practice } = parsePractice(makePracticeGroup());
    expect(practice.id).toBe('GC');
    expect(practice.title).toBe('Governance und Compliance');
    expect(practice.label).toBe('GC');
    expect(practice.altIdentifier).toBe('uuid-practice-1');
  });

  it('collects topics', () => {
    const { practice } = parsePractice(makePracticeGroup());
    expect(practice.topics).toHaveLength(1);
    expect(practice.topics[0].id).toBe('GC.1');
  });

  it('counts total controls across topics', () => {
    const multi = makePracticeGroup({
      groups: [
        makeGroup(),
        makeGroup({
          id: 'GC.2',
          title: 'Kontext',
          controls: [
            makeControl({ id: 'GC.2.1', title: 'Control 2.1' }),
            makeControl({ id: 'GC.2.2', title: 'Control 2.2' }),
          ],
        }),
      ],
    });
    const { practice, controls } = parsePractice(multi);
    expect(practice.controlCount).toBe(3);
    expect(controls).toHaveLength(3);
  });

  const STM_REMARKS =
    'Die Praktik Strukturmodellierung beschreibt den Informationsverbund.\n\n  Zweiter Absatz mit führendem Leerraum.\n';

  function makeStmGroup(labelProp: RawOscalGroup['props']): RawOscalGroup {
    return makePracticeGroup({
      id: 'STM',
      title: 'Strukturmodellierung',
      props: [{ name: 'alt-identifier', value: 'uuid-stm' }, ...(labelProp ?? [])],
      groups: [makeGroup({ id: 'STM.1', controls: [makeControl({ id: 'STM.1.1' })] })],
    });
  }

  it('projects label.remarks unchanged as description', () => {
    const { practice, controls } = parsePractice(
      makeStmGroup([{ name: 'label', value: 'STM', remarks: STM_REMARKS }]),
    );
    expect(practice.description).toBe(STM_REMARKS);
    expect(practice.id).toBe('STM');
    expect(practice.title).toBe('Strukturmodellierung');
    expect(practice.label).toBe('STM');
    expect(practice.topics.map((t) => t.id)).toEqual(['STM.1']);
    expect(controls.map((c) => c.id)).toEqual(['STM.1.1']);
    expect(controls[0].practiceId).toBe('STM');
  });

  it.each([
    ['missing label prop', []],
    ['label without remarks', [{ name: 'label', value: 'STM' }]],
    ['whitespace-only remarks', [{ name: 'label', value: 'STM', remarks: ' \n\t ' }]],
    ['remarks on another prop', [
      { name: 'label', value: 'STM' },
      { name: 'Taxonomy-L1', value: 'x', remarks: 'nicht die Praktik' },
    ]],
  ] as const)('omits description for %s', (_case, labelProp) => {
    const { practice } = parsePractice(makeStmGroup([...labelProp]));
    expect('description' in practice).toBe(false);
  });

  it.each([
    ['overview part', 'Überblick\n', undefined, 'Überblick\n'],
    ['overview part before remarks', 'Überblick', STM_REMARKS, 'Überblick'],
    ['remarks when the overview part is blank', ' \n', STM_REMARKS, STM_REMARKS],
  ])('projects the description from %s', (_case, prose, remarks, expected) => {
    const { practice } = parsePractice({
      ...makeStmGroup([{ name: 'label', value: 'STM', remarks }]),
      parts: [{ name: 'overview', prose }],
    });
    expect(practice.description).toBe(expected);
  });

  it('keeps topic label remarks out of the practice description', () => {
    const { practice } = parsePractice(makePracticeGroup({
      groups: [makeGroup({ props: [{ name: 'label', value: '1', remarks: 'Themenprosa' }] })],
    }));
    expect('description' in practice).toBe(false);
    expect('description' in practice.topics[0]).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/*  parseMetadata Tests                                                */
/* ------------------------------------------------------------------ */

describe('parseMetadata', () => {
  it('parses all metadata fields', () => {
    const catalog = makeCatalog().catalog;
    const meta = parseMetadata(catalog);
    expect(meta.title).toBe('Anwenderkatalog Grundschutz++');
    expect(meta.lastModified).toBe('2026-03-05T08:08:21Z');
    expect(meta.version).toBe('2026-03-05');
    expect(meta.oscalVersion).toBe('1.1.3');
    expect(meta.remarks).toBe('Test remarks');
    expect(meta.publisherName).toBe('BSI');
    expect(meta.publisherEmail).toBe('test@bsi.bund.de');
    expect(meta.props).toEqual([
      {
        name: 'resolution-tool',
        value: 'Grundschutz++ Navigator',
        ns: 'https://example.com/namespaces/tool',
      },
      {
        name: 'keywords',
        value: 'BSI, Grundschutz++',
        ns: undefined,
      },
    ]);
    expect(meta.links).toEqual([
      {
        href: '#resource-uuid',
        rel: 'reference',
        text: 'BSI IT-Grundschutz Edition 2023',
      },
    ]);
    expect(meta.roles).toEqual([{ id: 'creator', title: 'Ersteller' }]);
    expect(meta.parties).toEqual([
      {
        uuid: 'party-uuid',
        type: 'organization',
        name: 'BSI',
        email: 'test@bsi.bund.de',
      },
    ]);
    expect(meta.responsibleParties).toEqual([
      {
        roleId: 'creator',
        partyUuids: ['party-uuid'],
      },
    ]);
  });

  it('handles missing parties', () => {
    const catalog: RawOscalCatalog = {
      uuid: 'test',
      metadata: {
        title: 'Test',
        'last-modified': '2026-01-01',
        version: '1.0',
        'oscal-version': '1.1.3',
      },
      groups: [],
    };
    const meta = parseMetadata(catalog);
    expect(meta.publisherName).toBeUndefined();
    expect(meta.publisherEmail).toBeUndefined();
    expect(meta.props).toEqual([]);
    expect(meta.links).toEqual([]);
    expect(meta.roles).toEqual([]);
    expect(meta.parties).toEqual([]);
    expect(meta.responsibleParties).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/*  parseCatalog Integration Tests                                     */
/* ------------------------------------------------------------------ */

/** Die Katalogidentität ist Pflicht (ADR-1) und wird nie geraten. */
const GSPP = { catalogKey: 'gspp' } as const;

describe('parseCatalog', () => {
  it('parses a complete catalog document', () => {
    const catalog = parseCatalog(makeCatalog().catalog, GSPP);
    expect(catalog.uuid).toBe('test-uuid-1234');
    expect(catalog.metadata.title).toBe('Anwenderkatalog Grundschutz++');
    expect(catalog.practices).toHaveLength(1);
    expect(catalog.totalControls).toBe(1);
    expect(catalog.backMatter).toEqual([
      {
        uuid: 'resource-uuid',
        title: 'BSI IT-Grundschutz Edition 2023',
        rlinks: [
          {
            href: 'https://example.com/grundschutz-edition-2023.pdf',
            hashes: [{ algorithm: 'sha-256', value: 'abc123' }],
          },
        ],
      },
    ]);
  });

  it('exposes the practice description in catalog.practices', () => {
    const raw = makeCatalog().catalog;
    raw.groups = [makePracticeGroup({
      props: [{ name: 'label', value: 'GC', remarks: 'Beschreibung GC' }],
    })];
    const catalog = parseCatalog(raw, GSPP);
    expect(catalog.practices[0].description).toBe('Beschreibung GC');
  });

  it('builds controlsById map', () => {
    const catalog = parseCatalog(makeCatalog().catalog, GSPP);
    expect(catalog.controlsById.has('GC.1.1')).toBe(true);
    expect(catalog.controlsById.get('GC.1.1')?.title).toBe(
      'Errichtung und Aufrechterhaltung eines ISMS',
    );
  });

  it('controls array matches controlsById size', () => {
    const catalog = parseCatalog(makeCatalog().catalog, GSPP);
    expect(catalog.controls).toHaveLength(catalog.controlsById.size);
  });

  it('retains only centrally resolved control links when a resource UUID collides with a control ID', () => {
    const doc = makeCatalog();
    doc.catalog.groups = [
      makePracticeGroup({
        groups: [
          makeGroup({
            controls: [
              makeControl({
                id: 'GC.1.1',
                props: [{ name: 'alt-identifier', value: 'uuid-source' }],
                links: [
                  { href: '#resource-and-control', rel: 'related' },
                  { href: '#GC.1.3', rel: 'required' },
                ],
              }),
              makeControl({
                id: 'resource-and-control',
                props: [{ name: 'alt-identifier', value: 'uuid-collision' }],
                links: [],
              }),
              makeControl({
                id: 'GC.1.3',
                props: [{ name: 'alt-identifier', value: 'uuid-target' }],
                links: [],
              }),
            ],
          }),
        ],
      }),
    ];
    doc.catalog['back-matter'] = { resources: [{ uuid: 'resource-and-control' }] };

    const catalog = projectResolvedControlLinks(
      parseCatalogDocument(doc, {
        catalogKey: 'gspp',
        trustClass: 'class-1-verified-public',
      }),
    ).view;

    expect(catalog.controlsById.get('GC.1.1')?.links).toEqual([
      {
        targetId: 'GC.1.3',
        href: '#GC.1.3',
        rel: 'required',
        relStatus: 'custom',
        resourceFragment: undefined,
      },
    ]);
  });

  it('returns empty backMatter when the source catalog has none', () => {
    const doc = makeCatalog();
    delete doc.catalog['back-matter'];
    const catalog = parseCatalog(doc.catalog, GSPP);
    expect(catalog.backMatter).toEqual([]);
  });

  it('throws on invalid input', () => {
    expect(() => parseCatalog({}, GSPP)).toThrow('Invalid OSCAL catalog');
    expect(() => parseCatalog({ uuid: 'x' }, GSPP)).toThrow('Invalid OSCAL catalog');
    expect(() => parseCatalog(null, GSPP)).toThrow('Invalid OSCAL catalog');
  });

  it('interpretiert einen Envelope nicht mehr als Katalogkörper', () => {
    // Der frühere Fallback `doc.catalog ? doc.catalog : doc` hat den Envelope
    // ausgepackt. Die Root-Bestimmung liegt jetzt ausschließlich im Dispatch;
    // der Adapter sieht nur noch den Körper.
    expect(() => parseCatalog(makeCatalog(), GSPP)).toThrow('Invalid OSCAL catalog');
  });

  it('übernimmt die übergebene Katalogidentität, statt eine zu wählen', () => {
    // Kein Default mehr auf den unterstützten Katalog: Ein WLAN-Katalog käme
    // sonst als "gspp" heraus, sobald der Aufrufer die Identität vergisst.
    expect(parseCatalog(makeCatalog().catalog, GSPP).catalogKey).toBe('gspp');
    expect(
      parseCatalog(makeCatalog().catalog, { catalogKey: 'wlan' }).catalogKey,
    ).toBe('wlan');
  });

  it('builds a catalog-scoped controlsByAltIdentifier map', () => {
    const catalog = parseCatalog(makeCatalog().catalog, GSPP);
    expect(catalog.controlsByAltIdentifier.get('uuid-control-1')?.id).toBe('GC.1.1');
    expect(catalog.controlsByAltIdentifier.size).toBe(1);
  });

  it('rejects controls without alt-identifier', () => {
    const doc = makeCatalog();
    doc.catalog.groups = [
      makePracticeGroup({
        groups: [makeGroup({ controls: [makeControl({ props: [] })] })],
      }),
    ];
    expect(() => parseCatalog(doc.catalog, GSPP)).toThrow(
      'Missing alt-identifier for control "GC.1.1" in catalog "gspp"',
    );
  });

  it('rejects duplicate alt-identifiers within one catalog', () => {
    const doc = makeCatalog();
    doc.catalog.groups = [
      makePracticeGroup({
        groups: [
          makeGroup({
            controls: [makeControl({ id: 'GC.1.1' }), makeControl({ id: 'GC.1.2' })],
          }),
        ],
      }),
    ];
    expect(() => parseCatalog(doc.catalog, GSPP)).toThrow(
      'Duplicate alt-identifier "uuid-control-1" in catalog "gspp"',
    );
  });

  it('rejects duplicate control ids within one catalog', () => {
    const doc = makeCatalog();
    doc.catalog.controls = [
      makeControl({ props: [{ name: 'alt-identifier', value: 'uuid-control-root' }] }),
    ];
    doc.catalog.groups = [
      makePracticeGroup({ groups: [makeGroup({ controls: [makeControl()] })] }),
    ];
    expect(() => parseCatalog(doc.catalog, GSPP)).toThrow(
      'Duplicate control id "GC.1.1" in catalog "gspp"',
    );
  });

  it('rejects duplicate control ids below groups the projection does not visit', () => {
    const doc = makeCatalog();
    doc.catalog.controls = [
      makeControl({ props: [{ name: 'alt-identifier', value: 'uuid-control-root' }] }),
    ];
    doc.catalog.groups = [
      makePracticeGroup({
        groups: [makeGroup({ controls: [], groups: [makeGroup({ id: 'GC.1.X' })] })],
      }),
    ];
    expect(() => parseCatalog(doc.catalog, GSPP)).toThrow(
      'Duplicate control id "GC.1.1" in catalog "gspp"',
    );
  });

  it('handles catalog with multiple practices', () => {
    const doc = makeCatalog();
    doc.catalog.groups = [
      makePracticeGroup(),
      makePracticeGroup({
        id: 'STM',
        title: 'Strukturmodellierung',
        props: [{ name: 'label', value: 'STM' }],
        groups: [
          makeGroup({
            id: 'STM.1',
            title: 'Definition',
            controls: [
              makeControl({
                id: 'STM.1.1',
                title: 'Informationsverbund',
                props: [{ name: 'alt-identifier', value: 'uuid-control-stm-1' }],
              }),
              makeControl({
                id: 'STM.1.2',
                title: 'Anforderungspaket',
                props: [{ name: 'alt-identifier', value: 'uuid-control-stm-2' }],
              }),
            ],
          }),
        ],
      }),
    ];
    const catalog = parseCatalog(doc.catalog, GSPP);
    expect(catalog.practices).toHaveLength(2);
    expect(catalog.totalControls).toBe(3);
    expect(catalog.controlsById.has('STM.1.1')).toBe(true);
    expect(catalog.controlsById.has('STM.1.2')).toBe(true);
  });
});
