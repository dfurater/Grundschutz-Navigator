import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefCallback,
} from 'react';
import {
  IconArrowLeft,
  IconCheck,
  IconLink,
} from '@/components/icons';
import { controlDisplayId, linkTargetDisplayId } from '@/domain/identifierDisplay';
import type { IncomingControlLink } from '@/domain/controlRelationships';
import type { Control } from '@/domain/models';
import type { CatalogKey } from '@/domain/sourceRegistry';
import {
  referenceDocumentFromCatalog,
  resolveControlReferences,
} from '@/domain/referenceResolution';
import { segmentStatement } from '@/domain/statementSegments';
import { resolveControlVocabularies } from '@/domain/vocabulary';
import {
  resolvePracticeVocabulary,
  resolveTopicVocabulary,
} from '@/domain/taxonomyVocabulary';
import { useActiveVocabulary } from '@/hooks/useActiveVocabulary';
import { useCatalog } from '@/hooks/useCatalog';
import { useClipboard } from '@/hooks/useClipboard';
import { useGuidanceOverflow } from '@/hooks/useGuidanceOverflow';
import { useOverlayScrollbars } from '@/hooks/useOverlayScrollbars';
import { VocabularyEntryCard } from '@/features/vocabularies/VocabularyEntryCard';
import { buildControlUrlForControl } from '@/app/routes';
import {
  buildClassificationLegendEntries,
  ControlClassification,
  hasClassificationCriteria,
} from './ControlClassification';
import { buildLinkLegendEntries, ControlDependencies } from './ControlDependencies';
import { ControlDetailSection } from './ControlDetailSection';
import { ControlSources } from './ControlSources';
import { ControlGuidance } from './ControlGuidance';
import { ControlHierarchy } from './ControlHierarchy';
import { ControlMetadata } from './ControlMetadata';
import { buildRelevanceLegendEntries } from './ControlSecurityTargets';
import { ControlSecurityContext } from './ControlSecurityContext';
import { ControlStatement } from './ControlStatement';
import { ControlStatementDetails, type RestDetail } from './ControlStatementDetails';
import { ControlSubjectGroup, ControlWlanTaxonomy } from './ControlTaxonomy';
import { ControlTaxonomyBreadcrumb } from './ControlTaxonomyBreadcrumb';
import { controlIdColumnStyle } from './ControlListLink';
import {
  SubSectionHeading,
  subSectionStackClass,
  type RenderVocabularyCard,
} from './ControlVocabularyPrimitives';

/**
 * Platzhalter für eine Taxonomie-Ebene, deren Quellgruppe keine `id` trägt
 * (OSCAL 1.1.3: `group.id` ist optional). Es wird bewusst kein Ersatzbezeichner
 * erfunden — die Ebene ist nicht adressierbar (GSPP-242).
 */
const UNBENANNTE_TAXONOMIE = 'Ohne Gruppenkennung';
const MIN_TABLET_DETAIL_SCROLL_HEIGHT = 32;

/**
 * `panel`: Standardkopf mit eigenem Scrollbereich (Desktop-Spalte).
 * `tablet-panel`: kompakter, fester Kopf mit eigenem Scrollbereich (Tablet-Inline-Panel).
 * `page`: im Dokumentfluss ohne eigenen Scrollbereich — das Dokument scrollt (mobile Seitenansicht, GSPP-447).
 */
export type ControlDetailLayout = 'panel' | 'tablet-panel' | 'page';

export interface ControlDetailProps {
  readonly control: Control;
  readonly controlsById?: Map<string, Control>;
  readonly incomingLinks?: IncomingControlLink[];
  readonly parentControl?: Control;
  readonly childControls?: Control[];
  readonly onClose: () => void;
  readonly onNavigateToControl?: (control: Control) => void;
  /** Standard `panel`, siehe `ControlDetailLayout`. */
  readonly layout?: ControlDetailLayout;
  /** Optionale ID der Detailüberschrift (`[data-control-detail-title]`). */
  readonly titleId?: string;
}

export function getControlDetailUrl(
  catalogKey: CatalogKey,
  control: Pick<Control, 'id' | 'altIdentifier'>,
  options: {
    origin?: string;
    baseUrl?: string;
  } = {},
) {
  const origin = options.origin ?? globalThis.location.origin;
  const baseUrl = options.baseUrl ?? import.meta.env.BASE_URL;
  const normalizedBaseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const relativeControlUrl = buildControlUrlForControl(catalogKey, control).slice(1);

  return new URL(relativeControlUrl, new URL(normalizedBaseUrl, origin)).toString();
}

function useTabletDetailScrollMode(
  controlStateKey: string,
  isTabletPanel: boolean,
  scrollAreaRef: RefCallback<HTMLDivElement>,
) {
  const detailRootRef = useRef<HTMLDivElement>(null);
  const detailHeaderRef = useRef<HTMLDivElement>(null);
  const detailContentRef = useRef<HTMLDivElement>(null);
  const scrollTopForModeChangeRef = useRef<number | null>(null);
  const [needsSingleTabletScrollArea, setNeedsSingleTabletScrollArea] = useState(false);
  const usesSingleTabletScrollArea = isTabletPanel && needsSingleTabletScrollArea;

  const detailRootScrollRef = useCallback((element: HTMLDivElement | null) => {
    detailRootRef.current = element;
    if (usesSingleTabletScrollArea) return scrollAreaRef(element);
    return undefined;
  }, [scrollAreaRef, usesSingleTabletScrollArea]);

  const detailContentScrollRef = useCallback((element: HTMLDivElement | null) => {
    detailContentRef.current = element;
    if (!usesSingleTabletScrollArea) return scrollAreaRef(element);
    return undefined;
  }, [scrollAreaRef, usesSingleTabletScrollArea]);

  useLayoutEffect(() => {
    if (!isTabletPanel) return;

    const root = detailRootRef.current;
    const header = detailHeaderRef.current;
    if (!root || !header) return;

    const updateScrollMode = () => {
      const useSingleScrollArea =
        root.clientHeight - header.offsetHeight < MIN_TABLET_DETAIL_SCROLL_HEIGHT;
      if (useSingleScrollArea === usesSingleTabletScrollArea) return;

      const currentScrollArea = usesSingleTabletScrollArea
        ? root
        : detailContentRef.current;
      scrollTopForModeChangeRef.current = currentScrollArea?.scrollTop ?? 0;
      setNeedsSingleTabletScrollArea(useSingleScrollArea);
    };
    updateScrollMode();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(updateScrollMode);
    observer.observe(root);
    observer.observe(header);

    return () => observer.disconnect();
  }, [controlStateKey, isTabletPanel, usesSingleTabletScrollArea]);

  useLayoutEffect(() => {
    const scrollTop = scrollTopForModeChangeRef.current;
    if (scrollTop === null) return;

    const nextScrollArea = usesSingleTabletScrollArea
      ? detailRootRef.current
      : detailContentRef.current;
    if (nextScrollArea) nextScrollArea.scrollTop = scrollTop;
    scrollTopForModeChangeRef.current = null;
  }, [usesSingleTabletScrollArea]);

  return {
    detailContentScrollRef,
    detailHeaderRef,
    detailRootScrollRef,
    usesSingleTabletScrollArea,
  };
}

function getDetailContentClassName(isPage: boolean, usesSingleTabletScrollArea: boolean) {
  if (isPage) return 'flex flex-col gap-5 p-4';
  if (usesSingleTabletScrollArea) {
    return 'flex shrink-0 flex-col gap-5 p-4 pb-safe-detail desktop:pb-4';
  }
  return 'flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 pb-safe-detail desktop:pb-4';
}

export function ControlDetail({
  control,
  controlsById,
  incomingLinks = [],
  parentControl,
  childControls = [],
  onClose,
  onNavigateToControl,
  layout = 'panel',
  titleId,
}: ControlDetailProps) {
  const { vocabularyRegistry, catalog, catalogDocument } = useCatalog();
  if (!catalog) {
    throw new Error('ControlDetail requires a loaded catalog context');
  }

  const catalogKey = catalog.catalogKey;
  const isPage = layout === 'page';
  const isTabletPanel = layout === 'tablet-panel';
  const copyErrorFallbackRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useOverlayScrollbars<HTMLDivElement>(!isPage);
  const controlStateKey = `${catalogKey}:${control.id}`;
  const {
    detailContentScrollRef,
    detailHeaderRef,
    detailRootScrollRef,
    usesSingleTabletScrollArea,
  } = useTabletDetailScrollMode(controlStateKey, isTabletPanel, scrollAreaRef);
  const {
    copy: copyLink,
    copied: linkCopied,
    error: linkCopyError,
  } = useClipboard();
  // Fehlerpfad: Der Direktlink-Fallback muss stabil gerendert bleiben — ein
  // erneuter Kopierversuch darf ihn nicht unmounten, sonst verliert eine
  // markierte URL ihre Auswahl (Greptile-Finding PR #155). Der Zähler hält
  // die Anzeige über ALLE gleichzeitig laufenden Versuche offen; nur der
  // Abschluss des letzten Versuchs kann sie entfernen (Race-sicher).
  const [pendingCopyRetries, setPendingCopyRetries] = useState(0);
  const showCopyError = Boolean(linkCopyError) || pendingCopyRetries > 0;

  // Scrollt nur beim Erscheinen des Fallbacks; ein späterer Wechsel des
  // Scrollbereichs behält die wiederhergestellte Leseposition.
  useEffect(() => {
    if (!showCopyError || isPage) return;
    const fallback = copyErrorFallbackRef.current;
    const scrollArea = fallback?.closest<HTMLElement>('[data-control-detail-scroll]');
    if (!fallback || !scrollArea) return;

    const offset = fallback.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top;
    scrollArea.scrollTop = Math.max(0, scrollArea.scrollTop + offset);
  }, [isPage, showCopyError]);
  const {
    isActive: isVocabularyActive,
    toggle: toggleVocabulary,
  } = useActiveVocabulary({ scopeId: controlStateKey });
  const {
    ref: guidanceRef,
    expanded: guidanceExpanded,
    hasOverflow: guidanceHasOverflow,
    toggleExpanded: toggleGuidanceExpanded,
  } = useGuidanceOverflow({
    scopeId: controlStateKey,
    enabled: Boolean(control.guidance),
  });
  const resolvedVocabularies = useMemo(
    () => resolveControlVocabularies(vocabularyRegistry, control),
    [control, vocabularyRegistry],
  );
  const resolvedControlReferences = useMemo(() => {
    if (!catalogDocument) return [];

    return resolveControlReferences({
      document: referenceDocumentFromCatalog(catalogDocument),
      controlId: control.id,
      catalogsByKey: new Map([[
        catalog.catalogKey,
        controlsById ? { ...catalog, controlsById } : catalog,
      ]]),
    });
  }, [catalog, catalogDocument, control.id, controlsById]);
  const renderVocabularyCard = useCallback<RenderVocabularyCard>(
    (resolution, options) => (
      <VocabularyEntryCard
        resolution={resolution}
        hiddenColumns={options?.hiddenColumns}
      />
    ),
    [],
  );
  // Ohne Gruppen-`id` gibt es keinen adressierbaren Taxonomie-Eintrag. Der
  // Vergleich muss die Abwesenheit ausdrücklich ausschließen, sonst würde
  // `undefined === undefined` das Control der ersten id-losen Gruppe
  // zuschreiben — eine falsche Zuordnung statt einer fehlenden (GSPP-242).
  const practice =
    control.practiceId === undefined
      ? undefined
      : catalog.practices.find((candidate) => candidate.id === control.practiceId);
  const topic =
    control.groupId === undefined
      ? undefined
      : practice?.topics.find((candidate) => candidate.id === control.groupId);
  const practiceName = practice?.title ?? control.practiceId ?? UNBENANNTE_TAXONOMIE;
  const topicName = topic?.title ?? control.groupDisplayId ?? control.groupId ?? UNBENANNTE_TAXONOMIE;
  const practiceVocabulary = useMemo(
    () => resolvePracticeVocabulary(vocabularyRegistry, practice),
    [practice, vocabularyRegistry],
  );
  const topicVocabulary = useMemo(
    () => resolveTopicVocabulary(vocabularyRegistry, topic),
    [topic, vocabularyRegistry],
  );

  // GSPP-303 T9: EIN Segmentierungslauf für Satz (`ControlStatement`) und
  // Restzeilen (`ControlStatementDetails`, `missing`); T10 reicht das
  // Ergebnis als `precomputed` durch (Single-Run, keine Re-Segmentierung).
  const statementSegmentation = useMemo(() => {
    const input = {
      statementRaw: control.statementRaw,
      params: control.params,
      practiceTitle: practiceName,
      modalverb: control.modalverb,
      handlungsworte: control.statementProps.handlungsworte,
      ergebnis: control.statementProps.ergebnis,
      praezisierung: control.statementProps.praezisierung,
    };
    return { input, result: segmentStatement(input) };
  }, [control, practiceName]);
  const statementDetails: RestDetail[] = [
    {
      key: 'ergebnis',
      label: 'Ergebnis',
      value: control.statementProps.ergebnis ?? '',
      resolution: resolvedVocabularies.statement.ergebnis,
    },
    {
      key: 'praezisierung',
      label: 'Präzisierung',
      value: control.statementProps.praezisierung ?? '',
      resolution: resolvedVocabularies.statement.praezisierung,
    },
    {
      key: 'handlungsworte',
      label: 'Handlungswort',
      value: control.statementProps.handlungsworte ?? '',
      resolution: resolvedVocabularies.statement.handlungsworte,
    },
    {
      key: 'dokumentation',
      label: 'Dokumentationsvorgabe',
      value: control.statementProps.dokumentation ?? '',
      resolution: resolvedVocabularies.statement.dokumentation,
    },
  ];
  const hasCriteria = hasClassificationCriteria(control);
  const hasTargetObjects = control.statementProps.zielobjektKategorien.length > 0;
  const hasAnforderung = hasCriteria
    || Boolean(statementSegmentation.input.statementRaw)
    || Boolean(control.statement)
    || statementDetails.some((detail) => detail.value !== '')
    || hasTargetObjects;

  const hasSecurityTargetRelevance = (control.confidentialityProp?.value ?? control.confidentiality) !== undefined
    || (control.integrityProp?.value ?? control.integrity) !== undefined
    || (control.availabilityProp?.value ?? control.availability) !== undefined
    || (control.authenticityProp?.value ?? control.authenticity) !== undefined;
  const hasRisikenUndSchutzziele = hasSecurityTargetRelevance
    || control.threats.length > 0;
  // Tags und WLAN-Taxonomie hängen im OSCAL an der Anforderung selbst und
  // stehen im Block „Einordnung“. Zielobjekte liegen im Anforderungssatz
  // (`statement`-Part) und erscheinen deshalb im Block „Anforderung“.
  const hasEinordnung = control.tags.length > 0
    || control.taxonomy.length > 0;

  // Spiegelt die Null-Guards von `ControlDependencies` (aufgelöste Out-Links
  // bzw. reine In-Links) und `ControlSources` (keine Kontroll-/Provenienz-
  // Referenzen), damit Gruppen-Beschriftungen nur bei Inhalt stehen.
  const resolvedOutgoingLinks = control.links.filter((link) => controlsById?.has(link.targetId));
  const outgoingLinkTargetIds = new Set(resolvedOutgoingLinks.map((link) => link.targetId));
  const hasOutgoingLinks = resolvedOutgoingLinks.length > 0;
  const incomingOnlyControlIds = incomingLinks
    .map((incoming) => incoming.control.id)
    .filter((id) => !outgoingLinkTargetIds.has(id));
  const hasIncomingOnlyLinks = incomingOnlyControlIds.length > 0;
  const hasRelatedLinks = hasOutgoingLinks || hasIncomingOnlyLinks;
  const hasSources = resolvedControlReferences.some(
    (reference) => reference.kind !== 'control' && reference.kind !== 'provenance',
  );
  const hasZusammenhaenge = childControls.length > 0 || hasRelatedLinks || hasSources;
  // Eine Kennungsspalte für Erweiterungen und Verknüpfungen, bemessen an der
  // längsten dort sichtbaren Kennung (GSPP-447).
  const linkIdColumnStyle = controlIdColumnStyle([
    ...childControls.map(controlDisplayId),
    ...resolvedOutgoingLinks.map(linkTargetDisplayId),
    ...incomingLinks.map((incoming) => controlDisplayId(incoming.control)),
  ]);

  const schutzzieleLegendEntries = hasSecurityTargetRelevance
    ? buildRelevanceLegendEntries([
      resolvedVocabularies.securityTargetLevels.confidentiality,
      resolvedVocabularies.securityTargetLevels.integrity,
      resolvedVocabularies.securityTargetLevels.availability,
      resolvedVocabularies.securityTargetLevels.authenticity,
    ])
    : [];

  const handleCopyLink = () => {
    const url = getControlDetailUrl(catalogKey, control);
    if (showCopyError) {
      setPendingCopyRetries((pending) => pending + 1);
      void copyLink(url).finally(() => {
        // Nur der letzte laufende Versuch darf die Anzeige schließen —
        // sonst entfernt ein früher fertig werdender älterer Versuch den
        // Fallback unter einem noch laufenden neueren Versuch (Race).
        setPendingCopyRetries((pending) => Math.max(0, pending - 1));
      });
      return;
    }
    void copyLink(url);
  };

  const copyErrorFallback = showCopyError && (
    <div ref={copyErrorFallbackRef} className="mb-2 space-y-1.5 rounded-md bg-[var(--color-danger-surface)] px-3 py-2">
      <p role="alert" className="text-xs text-[var(--color-danger-text)]">
        Kopieren nicht möglich. Bitte den vollständigen Wert manuell markieren und kopieren.
      </p>
      <code
        aria-label="Direktlink zum manuellen Kopieren"
        className="block select-all break-all font-mono text-xs text-[var(--color-text-primary)]"
      >
        {getControlDetailUrl(catalogKey, control)}
      </code>
      <button
        type="button"
        onClick={handleCopyLink}
        className="rounded-md px-2 py-1 text-xs font-medium text-[var(--color-accent-default)] transition-colors hover:bg-[var(--color-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)]"
      >
        Erneut kopieren
      </button>
    </div>
  );
  const taxonomyBreadcrumb = (
    <ControlTaxonomyBreadcrumb
      practiceName={practiceName}
      topicName={topicName}
      hasTopic={Boolean(topic)}
      practiceVocabulary={practiceVocabulary}
      topicVocabulary={topicVocabulary}
      isVocabularyActive={isVocabularyActive}
      onToggleVocabulary={toggleVocabulary}
      renderVocabularyCard={renderVocabularyCard}
    />
  );
  const parentControlLink = parentControl && (
    <button
      type="button"
      onClick={() => onNavigateToControl?.(parentControl)}
      aria-label={`Teil von ${controlDisplayId(parentControl)} ${parentControl.title}`}
      className="group relative mt-1.5 flex items-baseline gap-1.5 rounded text-left text-xs text-[var(--color-text-muted)] after:absolute after:-inset-y-3 after:inset-x-0 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] desktop:after:-inset-y-1"
    >
      {/* Leerzeichen zwischen den Flex-Kindern: unsichtbar, aber beim Kopieren erhalten. */}
      <span aria-hidden="true">↳</span>{' '}
      <span>Teil von</span>{' '}
      <span className="catalog-reference-text shrink-0">{controlDisplayId(parentControl)}</span>{' '}
      <span className="text-primary-main group-hover:underline">{parentControl.title}</span>
    </button>
  );

  return (
    <div
      ref={detailRootScrollRef}
      data-control-detail-root
      data-control-detail-scroll={usesSingleTabletScrollArea ? '' : undefined}
      className={`${isPage ? '' : 'h-full min-h-0'} flex flex-col bg-[var(--color-surface-raised)] ${usesSingleTabletScrollArea ? 'overflow-y-auto' : ''}`}
    >
      {/* Header */}
      <div
        ref={detailHeaderRef}
        data-control-detail-header
        className={`${isPage ? '' : 'shrink-0'} p-4 border-b border-[var(--color-border-default)]`}
      >
        <div className="flex items-center gap-2 mb-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Zurück zur Übersicht"
            className="flex h-11 w-11 desktop:h-10 desktop:w-10 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)]"
          >
            <IconArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <span className="catalog-reference-text flex-1">
            {controlDisplayId(control)}
          </span>
          <button
            type="button"
            onClick={handleCopyLink}
            aria-label={linkCopied ? 'Kopiert' : 'Link kopieren'}
            title="Direktlink kopieren"
            className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-accent-default)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)]"
          >
            {linkCopied ? (
              <>
                <IconCheck className="h-4 w-4 text-success-text" aria-hidden="true" />
                <span className="text-success-text">Kopiert</span>
              </>
            ) : (
              <>
                <IconLink className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Link kopieren</span>
              </>
            )}
          </button>
        </div>
        {isPage && copyErrorFallback}
        {!isTabletPanel && taxonomyBreadcrumb}
        {/* Fokusziel beim Öffnen der mobilen Seitenansicht (`useDocumentDetailPage`). */}
        <h2 id={titleId} data-control-detail-title tabIndex={-1} className="type-page-title focus:outline-none">
          {control.title}
        </h2>
        {!isTabletPanel && parentControlLink}
      </div>

      {/* Content: alle Blöcke gleich aufgebaut – Leiste, Inhalt auf Weiß, 20 px Abstand (Owner 26.09.2026). */}
      {/* Überlagernde Scrollleiste: Aufklappen ändert die Textbreite nicht. */}
      {/*
        Als Seite scrollt das Dokument; das Attribut bleibt die Tooltip-Begrenzung.
        Unten 16 px wie oben: Als Seite folgt die Fußzeile, als Panel kommt der
        Sicherheitsabstand des Geräts hinzu, statt die 16 px zu ersetzen.
      */}
      <div
        ref={detailContentScrollRef}
        data-control-detail-scroll={usesSingleTabletScrollArea ? undefined : ''}
        className={getDetailContentClassName(isPage, usesSingleTabletScrollArea)}
      >
        {!isPage && copyErrorFallback}
        {isTabletPanel && (
          <>
            {taxonomyBreadcrumb}
            {parentControlLink}
          </>
        )}
        {hasAnforderung && (
          <ControlStatement
            statement={control.statement}
            criteria={hasCriteria ? <ControlClassification control={control} /> : undefined}
            legend={{
              id: 'legende-anforderung',
              entries: buildClassificationLegendEntries(control, resolvedVocabularies),
            }}
            segments={{
              input: statementSegmentation.input,
              precomputed: statementSegmentation.result,
              practiceResolution: practiceVocabulary,
              handlungswortResolution: resolvedVocabularies.statement.handlungsworte,
              ergebnisResolution: resolvedVocabularies.statement.ergebnis,
              praezisierungResolution: resolvedVocabularies.statement.praezisierung,
              isVocabularyActive,
              onToggleVocabulary: toggleVocabulary,
              renderVocabularyCard,
            }}
          >
            <ControlStatementDetails
              details={statementDetails}
              missing={statementSegmentation.result.missing}
              isVocabularyActive={isVocabularyActive}
              onToggleVocabulary={toggleVocabulary}
              renderVocabularyCard={renderVocabularyCard}
            >
              {hasTargetObjects && (
                <ControlSubjectGroup
                  kind="zielobjekte"
                  control={control}
                  resolvedVocabularies={resolvedVocabularies}
                  isVocabularyActive={isVocabularyActive}
                  onToggleVocabulary={toggleVocabulary}
                  renderVocabularyCard={renderVocabularyCard}
                />
              )}
            </ControlStatementDetails>
          </ControlStatement>
        )}
        <ControlGuidance
          guidance={control.guidance}
          guidanceRef={guidanceRef}
          expanded={guidanceExpanded}
          hasOverflow={guidanceHasOverflow}
          onToggleExpanded={toggleGuidanceExpanded}
        />
        {hasRisikenUndSchutzziele && (
          <ControlDetailSection
            heading="Schutzziele und Gefährdungen"
            legend={{ id: 'legende-schutzziele', entries: schutzzieleLegendEntries }}
          >
            <ControlSecurityContext
              control={control}
              resolvedVocabularies={resolvedVocabularies}
              isVocabularyActive={isVocabularyActive}
              onToggleVocabulary={toggleVocabulary}
              renderVocabularyCard={renderVocabularyCard}
            />
          </ControlDetailSection>
        )}
        {hasEinordnung && (
          <ControlDetailSection heading="Einordnung">
            <div className={subSectionStackClass}>
              <ControlSubjectGroup
                kind="tags"
                control={control}
                resolvedVocabularies={resolvedVocabularies}
                isVocabularyActive={isVocabularyActive}
                onToggleVocabulary={toggleVocabulary}
                renderVocabularyCard={renderVocabularyCard}
              />
              {control.taxonomy.length > 0 && (
                <ControlWlanTaxonomy control={control} />
              )}
            </div>
          </ControlDetailSection>
        )}
        {hasZusammenhaenge && (
          <ControlDetailSection
            heading="Zusammenhänge"
            legend={hasRelatedLinks ? { id: 'legende-zusammenhaenge', entries: buildLinkLegendEntries() } : undefined}
          >
            <div className={subSectionStackClass} style={linkIdColumnStyle}>
              {childControls.length > 0 && (
                <div>
                  <SubSectionHeading>Erweiterungen</SubSectionHeading>
                  <ControlHierarchy
                    childControls={childControls}
                    onNavigateToControl={onNavigateToControl}
                  />
                </div>
              )}
              {hasRelatedLinks && (
                <div>
                  <SubSectionHeading>Verknüpft</SubSectionHeading>
                  <ControlDependencies
                    links={control.links}
                    controlsById={controlsById}
                    incomingLinks={incomingLinks}
                    onNavigateToControl={onNavigateToControl}
                  />
                </div>
              )}
              {hasSources && (
                <div>
                  <SubSectionHeading>Quellen</SubSectionHeading>
                  <ControlSources references={resolvedControlReferences} />
                </div>
              )}
            </div>
          </ControlDetailSection>
        )}
        <ControlMetadata
          parentId={control.parentId}
          altIdentifier={control.altIdentifier}
          controlClass={control.controlClass}
          hasResolvedParent={Boolean(parentControl)}
        />
      </div>
    </div>
  );
}
