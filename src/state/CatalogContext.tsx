// =============================================================================
// CatalogContext — Loads, parses, and verifies the shipped BSI catalogs
//
// Provides the entire catalog state to the component tree.
//
// Seit GSPP-284 hält der Kontext eine Katalogsammlung statt genau eines
// Katalogs. Der Einstiegskatalog wird eager geladen, jeder weitere erst, wenn
// eine Route ihn auswählt — der Initial-Load wächst deshalb nicht mit der Zahl
// ausgelieferter Kataloge. Integritätsprüfung, Vertrauensklasse und
// Fehlerzustand hängen je Katalog, damit ein beschädigter Katalog die übrigen
// nicht unbrauchbar macht.
// =============================================================================

import {
  createContext,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  CatalogDirectoryEntry,
  CatalogState,
  VerificationResult,
  VocabularyProvenance,
  VocabularyRegistry,
  VocabularyRegistryData,
} from '@/domain/models';
import { ENTRY_CATALOG_KEY, type CatalogKey } from '@/domain/sourceRegistry';
import { buildVocabularyRegistry } from '@/domain/vocabulary';
import {
  fetchCatalogWithBuffer,
  fetchVocabularyProvenance,
  verifyArtifactIntegrity,
} from '@/domain/integrity';
import {
  buildSupportedCatalogDescriptors,
  createProvenanceRequests,
  loadCatalogArtifacts,
  loadCatalogDirectory,
  optionalCatalogFacts,
  toCatalogErrorMessage,
  type SupportedCatalogDescriptor,
} from '@/state/catalogArtifacts';

import {
  catalogReducer,
  createInitialState,
  projectPublicState,
} from '@/state/catalogReducer';

export type { SupportedCatalogDescriptor } from '@/state/catalogArtifacts';

export const CatalogContext = createContext<CatalogState>(
  projectPublicState(createInitialState(ENTRY_CATALOG_KEY), () => {}),
);

/* ------------------------------------------------------------------ */
/*  Provider                                                           */
/* ------------------------------------------------------------------ */

export interface CatalogProviderProps {
  readonly children: ReactNode;
  readonly prerender?: boolean;
  /** Override entry catalog URL (for testing) */
  readonly catalogUrl?: string;
  /** Override entry catalog metadata URL (for testing) */
  readonly metadataUrl?: string;
  /** Override vocabulary registry URL (for testing) */
  readonly vocabulariesUrl?: string;
  /** Override upstream sources provenance URL (for testing) */
  readonly upstreamSourcesMetadataUrl?: string;
  /**
   * Override the shipped catalog set (for testing). Erlaubt ein Fixture-Register
   * mit mehreren `supported`-Katalogen, das die reale Registry — die heute genau
   * einen ausgeliefert — nicht herstellen kann.
   */
  readonly supportedCatalogs?: readonly SupportedCatalogDescriptor[];
}

export function CatalogProvider({
  children,
  prerender = false,
  catalogUrl,
  metadataUrl,
  vocabulariesUrl = `${import.meta.env.BASE_URL}data/vocabularies.json`,
  upstreamSourcesMetadataUrl = `${import.meta.env.BASE_URL}data/upstream-sources-metadata.json`,
  supportedCatalogs,
}: CatalogProviderProps) {
  const descriptors = useMemo<readonly SupportedCatalogDescriptor[]>(() => {
    const base =
      supportedCatalogs ?? buildSupportedCatalogDescriptors(import.meta.env.BASE_URL);

    if (catalogUrl === undefined && metadataUrl === undefined) return base;

    return base.map((descriptor) =>
      descriptor.isEntryCatalog
        ? {
            ...descriptor,
            dataUrl: catalogUrl ?? descriptor.dataUrl,
            metadataUrl: metadataUrl ?? descriptor.metadataUrl,
          }
        : descriptor,
    );
  }, [supportedCatalogs, catalogUrl, metadataUrl]);

  const entryDescriptor = useMemo(() => {
    const entry = descriptors.find((descriptor) => descriptor.isEntryCatalog);
    if (!entry) {
      throw new Error('Catalog provider requires exactly one entry catalog descriptor');
    }
    return entry;
  }, [descriptors]);

  const descriptorByKey = useMemo(
    () => new Map(descriptors.map((descriptor) => [descriptor.catalogKey, descriptor])),
    [descriptors],
  );

  const [state, dispatch] = useReducer(
    catalogReducer,
    entryDescriptor.catalogKey,
    (entryKey) => createInitialState(entryKey, !prerender),
  );

  const entryRetryRequestedRef = useRef(false);
  const catalogRequestsRef = useRef(new Map<CatalogKey, {
    readonly descriptor: SupportedCatalogDescriptor;
    loading: boolean;
  }>());

  // Verzeichnis und Integritätsprüfung teilen je Metadaten-URL eine Anfrage: Die
  // Prüfung startet ihre eigene, das Verzeichnis schließt sich an (GSPP-483).
  const [{ start: startProvenanceRequest, join: joinProvenanceRequest }] =
    useState(createProvenanceRequests);

  const entryDataUrl = entryDescriptor.dataUrl;
  const entryMetadataUrl = entryDescriptor.metadataUrl;
  const entryCatalogKey = entryDescriptor.catalogKey;

  // Einstiegskatalog und Vokabulare: der eager Ladepfad für vollständige Daten.
  const cancelEntryLoadRef = useRef<(() => void) | null>(null);

  const startEntryLoad = useCallback(() => {
    cancelEntryLoadRef.current?.();
    let cancelled = false;
    cancelEntryLoadRef.current = () => {
      cancelled = true;
    };
    const isCancelled = () => cancelled;

    async function loadEntryCatalog() {
      dispatch({ type: 'CATALOG_LOAD_START', catalogKey: entryCatalogKey });

      // Start both artifact downloads together to reduce startup latency.
      const catalogPromise = loadCatalogArtifacts(
        { catalogKey: entryCatalogKey, dataUrl: entryDataUrl, metadataUrl: entryMetadataUrl, isEntryCatalog: true },
        isCancelled,
        startProvenanceRequest,
      ).then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      const vocabularyPromise = fetchCatalogWithBuffer(vocabulariesUrl).then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      // Die Provenienz der Vokabulare startet mit ihren Bytes; ausgewertet wird
      // sie erst nach dem Katalog.
      const vocabularyProvenancePromise = fetchVocabularyProvenance(upstreamSourcesMetadataUrl);
      vocabularyProvenancePromise.catch(() => {
        // Die Ablehnung wertet der Vokabularpfad unten aus.
      });

      // Auffangnetz um den gesamten eager Ladepfad: jeder Wurf zwischen hier und
      // dem abschließenden Dispatch muss als sichtbarer Ladefehler enden statt
      // als dauerhafter Ladezustand. Das betrifft besonders das Bauen der
      // Vokabular-Registry, die bei ungültigem JSON, unzulässiger Struktur oder
      // doppelten Werten wirft.
      try {
        // Der Einstiegskatalog entscheidet zuerst: schlägt er fehl, bleibt es
        // beim Fehlerzustand — unveränderte Bestandssemantik des eager Pfads.
        const catalogFetch = await catalogPromise;
        if (cancelled) return;

        if (!catalogFetch.ok) {
          entryRetryRequestedRef.current = false;
          dispatch({
            type: 'CATALOG_LOAD_ERROR',
            catalogKey: entryCatalogKey,
            error: toCatalogErrorMessage(catalogFetch.error),
          });
          return;
        }
        if (!catalogFetch.result) return;

        let vocabularyRegistry: VocabularyRegistry | null = null;
        let vocabularyProvenance: VocabularyProvenance | null = null;
        let vocabularyVerification: VerificationResult | null = null;

        const vocabularyFetch = await vocabularyPromise;
        if (cancelled) return;

        if (!vocabularyFetch.ok) {
          console.warn('Vocabulary artifacts not available. Runtime registry skipped.');
        } else {
          const { buffer: vocabularyBuffer, text: vocabularyText } = vocabularyFetch.result;

          vocabularyRegistry = buildVocabularyRegistry(
            JSON.parse(vocabularyText) as VocabularyRegistryData,
          );

          // Wie beim Katalog sperrt eine fehlende oder abweichende Prüfung die
          // Registry nicht; das Ergebnis erscheint auf /about (docs/INTEGRITY.md).
          try {
            vocabularyProvenance = await vocabularyProvenancePromise;
            if (!cancelled) {
              vocabularyVerification = await verifyArtifactIntegrity(
                vocabularyBuffer,
                vocabularyProvenance,
              );
            }
          } catch {
            console.warn(
              'Vocabulary provenance metadata not available. Integrity verification skipped.',
            );
          }
        }

        if (cancelled) return;
        const catalogResult = catalogFetch.result;
        // Die erste Katalogansicht ist das größte Rendern des Starts; als
        // Transition zerfällt es in Zeitscheiben (TBT, GSPP-744).
        startTransition(() => {
          dispatch({
            type: 'VOCABULARY_LOADED',
            vocabularyRegistry,
            vocabularyProvenance,
            vocabularyVerification,
          });
          dispatch({
            type: 'CATALOG_LOAD_SUCCESS',
            catalogKey: entryCatalogKey,
            ...catalogResult,
          });
        });
      } catch (err) {
        if (!cancelled) {
          entryRetryRequestedRef.current = false;
          dispatch({
            type: 'CATALOG_LOAD_ERROR',
            catalogKey: entryCatalogKey,
            error: toCatalogErrorMessage(err),
          });
        }
      }
    }

    void loadEntryCatalog();
  }, [
    entryCatalogKey,
    entryDataUrl,
    entryMetadataUrl,
    vocabulariesUrl,
    upstreamSourcesMetadataUrl,
    startProvenanceRequest,
  ]);

  useEffect(() => {
    entryRetryRequestedRef.current = false;
    startEntryLoad();
    return () => cancelEntryLoadRef.current?.();
  }, [startEntryLoad]);

  const [directory, setDirectory] = useState<{
    descriptors: readonly SupportedCatalogDescriptor[];
    entries: readonly CatalogDirectoryEntry[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadCatalogDirectory(descriptors, (entry) => {
      if (cancelled) return;
      setDirectory((current) => {
        const entries = current?.descriptors === descriptors
          ? current.entries
          : descriptors.map(({ catalogKey }) => ({ catalogKey, title: catalogKey }));
        return {
          descriptors,
          entries: entries.map((item) => item.catalogKey === entry.catalogKey ? entry : item),
        };
      });
    }, joinProvenanceRequest);
    return () => {
      cancelled = true;
    };
  }, [descriptors, joinProvenanceRequest]);

  // Eine neue Quelle ersetzt den laufenden Request für denselben Katalogschlüssel.
  const startCatalogLoad = useCallback((descriptor: SupportedCatalogDescriptor, retry = false) => {
    const { catalogKey } = descriptor;
    const requests = catalogRequestsRef.current;
    const previous = requests.get(catalogKey);
    if (previous?.descriptor === descriptor && (previous.loading || !retry)) return;

    const request = { descriptor, loading: true };
    requests.set(catalogKey, request);
    const isCancelled = () => requests.get(catalogKey) !== request;
    dispatch({ type: 'CATALOG_LOAD_START', catalogKey });
    loadCatalogArtifacts(descriptor, isCancelled, startProvenanceRequest)
      .then((result) => {
        if (!result || isCancelled()) return;
        dispatch({ type: 'CATALOG_LOAD_SUCCESS', catalogKey, ...result });
      })
      .catch((error: unknown) => {
        if (isCancelled()) return;
        dispatch({
          type: 'CATALOG_LOAD_ERROR',
          catalogKey,
          error: toCatalogErrorMessage(error),
        });
      })
      .finally(() => {
        request.loading = false;
      });
  }, [startProvenanceRequest]);

  // Entwertet alte Antworten vor dem nächsten Paint, auch bei einem Vorabruf.
  useLayoutEffect(() => {
    const requests = catalogRequestsRef.current;
    for (const [catalogKey, { descriptor: previous }] of requests) {
      const descriptor = descriptorByKey.get(catalogKey);
      if (!descriptor || descriptor.isEntryCatalog) requests.delete(catalogKey);
      else if (descriptor !== previous) startCatalogLoad(descriptor);
    }
  }, [descriptorByKey, startCatalogLoad]);

  const loadCatalog = useCallback((catalogKey: CatalogKey) => {
    const descriptor = descriptorByKey.get(catalogKey);
    if (descriptor && !descriptor.isEntryCatalog) startCatalogLoad(descriptor);
  }, [descriptorByKey, startCatalogLoad]);

  const activeCatalogKey = state.activeCatalogKey;
  useEffect(() => {
    loadCatalog(activeCatalogKey);
  }, [activeCatalogKey, loadCatalog]);

  const selectCatalog = useCallback(
    (catalogKey: CatalogKey) => {
      if (!descriptorByKey.has(catalogKey)) return;
      dispatch({ type: 'SELECT_CATALOG', catalogKey });
    },
    [descriptorByKey],
  );

  // Nur ein Fehler ist wiederholbar; der In-Flight-Merker des Ladepfads hält
  // parallele Requests desselben Katalogs aus.
  const retryCatalog = useCallback(
    (catalogKey: CatalogKey) => {
      if (!state.catalogs.get(catalogKey)?.error) return;

      if (catalogKey === entryCatalogKey) {
        if (entryRetryRequestedRef.current) return;
        entryRetryRequestedRef.current = true;
        startEntryLoad();
        return;
      }

      const descriptor = descriptorByKey.get(catalogKey);
      if (descriptor) startCatalogLoad(descriptor, true);
    },
    [descriptorByKey, entryCatalogKey, startCatalogLoad, startEntryLoad, state.catalogs],
  );

  const value = useMemo(() => {
    const projected = projectPublicState(state, selectCatalog);
    // Ein Ergebnis einer früheren Deskriptormenge darf neue URLs nicht benennen.
    const entries = directory?.descriptors === descriptors
      ? directory.entries
      : descriptors.map(({ catalogKey }) => ({ catalogKey, title: catalogKey }));
    return {
      ...projected,
      requestCatalog: loadCatalog,
      retryCatalog,
      catalogDirectory: entries.map((entry) => {
        const loaded = state.catalogs.get(entry.catalogKey);
        if (!loaded?.catalog) return entry;
        return {
          ...entry,
          ...optionalCatalogFacts(loaded.provenance),
          title: entry.catalogKey === state.activeCatalogKey ? loaded.catalog.metadata.title : entry.title,
          controlCount: loaded.catalog.totalControls,
        };
      }),
    };
  }, [state, selectCatalog, loadCatalog, retryCatalog, descriptors, directory]);

  return (
    <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>
  );
}
