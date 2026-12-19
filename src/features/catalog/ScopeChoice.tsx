import { Link } from 'react-router';
import { IconCheck } from '@/components/icons';
import type { usePracticeTooltip } from './usePracticeTooltip';

const SWITCH_NAVIGATION = { fromCatalogSwitcher: true } as const;
const numberFormat = new Intl.NumberFormat('de-DE');
export const focusRing = 'kbd-focus:outline-none kbd-focus:ring-2 kbd-focus:ring-inset kbd-focus:ring-[var(--color-focus-ring)]';

/** Zeile der Bereichsauswahl: „Alle Kontrollen“ oder eine adressierbare oberste Gruppe. */
interface ScopeChoiceProps {
  readonly href: string;
  readonly code?: string;
  readonly title: string;
  readonly count: number;
  readonly current: boolean;
  /** Anzeigekennung des geöffneten Themas, wenn diese Praktik es enthält: Die Zeile zeigt den Kontext und erhält beim Öffnen den Fokus. */
  readonly containsTopic?: string;
  /** Nur an Zeilen mit Beschreibung: Darüber findet `usePracticeTooltip` die Zeile seines Tooltips. */
  readonly practiceId?: string;
  readonly descriptionId?: string;
  readonly onSelectCurrent: () => void;
  readonly handlers?: ReturnType<ReturnType<typeof usePracticeTooltip>['rowHandlers']>;
}

export function ScopeChoice({ href, code, title, count, current, containsTopic, practiceId, descriptionId, onSelectCurrent, handlers }: ScopeChoiceProps) {
  const className = `flex min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm leading-snug wrap-anywhere ${current ? 'bg-primary-light font-semibold text-primary-main' : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'} ${containsTopic ? 'bg-[var(--color-surface-subtle)] font-medium' : ''} ${focusRing}`;
  const content = (
    <>
      {code !== undefined && (
        <span aria-hidden="true" className="min-w-10 shrink-0 whitespace-nowrap font-mono text-xs font-medium text-[var(--color-text-secondary)]">{code}</span>
      )}
      <span className="min-w-0 flex-1">
        {title}
        {containsTopic && (
          <span className="mt-0.5 block text-xs font-normal text-[var(--color-text-secondary)]">Enthält das geöffnete Thema {containsTopic}</span>
        )}
      </span>
      <span className="shrink-0 text-xs font-normal tabular-nums text-[var(--color-text-secondary)]">
        {numberFormat.format(count)} <span className="sr-only">{count === 1 ? 'Kontrolle' : 'Kontrollen'}</span>
      </span>
      <span className="grid w-4 shrink-0 place-items-center">{current && <IconCheck className="size-4" />}</span>
    </>
  );
  const shared = { 'data-practice-id': practiceId, 'data-initial-focus': containsTopic ? true : undefined, 'aria-describedby': descriptionId, className, ...handlers };
  return current ? (
    <button type="button" aria-current="true" onClick={onSelectCurrent} {...shared}>{content}</button>
  ) : (
    <Link to={href} state={SWITCH_NAVIGATION} {...shared}>{content}</Link>
  );
}
