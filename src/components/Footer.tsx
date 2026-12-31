import { Link } from 'react-router';
import { IconExternalLink, IconShieldCheck } from '@/components/icons';
import { useCatalog } from '@/hooks/useCatalog';
import { buildVocabularyIndexPath } from '@/app/routes';

export interface FooterProps {
  readonly className?: string;
  /**
   * Integritätsanzeige des aktiven Katalogs. Im Bereich Informationsverbünde
   * entfällt sie, damit sie nicht als Prüfaussage über eigene Daten gelesen
   * wird (ADR-11 §4).
   */
  readonly showVerification?: boolean;
}

const secondaryFooterLinks = [
  { to: '/about/', label: 'About' },
  { to: buildVocabularyIndexPath(), label: 'Vokabulare' },
  { to: '/datenschutz/', label: 'Datenschutz' },
  { to: '/lizenzen/', label: 'Lizenzen' },
  { to: '/impressum/', label: 'Impressum' },
] as const;

export function Footer({ className = '', showVerification = true }: FooterProps) {
  const { verification } = useCatalog();
  const verified = verification?.valid;

  const secondaryLinkClass =
    'inline-flex min-h-8 items-center whitespace-nowrap rounded px-2 text-[var(--color-text-muted)] desktop:min-h-6 desktop:px-0 hover:text-[var(--color-text-secondary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--color-focus-ring)]';

  return (
    <footer
      className={`shrink-0 border-t border-[var(--color-border-default)] bg-[var(--color-surface-base)] px-4 py-1 text-xs desktop:py-2 text-[var(--color-text-secondary)] sm:px-6 ${className}`}
      role="contentinfo"
    >
      <div className="flex flex-wrap items-center gap-x-3 text-[var(--color-text-secondary)]">
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-3 desktop:basis-auto desktop:flex-1 desktop:flex-nowrap">
          <span className="hidden shrink-0 whitespace-nowrap font-medium tracking-wide text-[var(--color-text-primary)] xl:inline">
            Grundschutz++ Navigator
          </span>
          <span aria-hidden="true" className="hidden text-[var(--color-text-muted)] xl:inline">/</span>
          <a
            href="https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek"
            target="_blank"
            rel="noopener noreferrer"
            className="catalog-link-color inline-flex min-h-8 min-w-0 items-center gap-1 rounded desktop:min-h-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--color-focus-ring)]"
          >
            <span className="hidden min-w-0 truncate sm:inline">
              Quelle: BSI Stand-der-Technik-Bibliothek
            </span>
            <span className="min-w-0 truncate sm:hidden">Quelle: BSI-Bibliothek</span>
            <IconExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="sr-only"> (öffnet in neuem Tab)</span>
          </a>
          {showVerification && verified !== undefined && (
            <Link
              to="/about/"
              className={`inline-flex min-h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded font-medium desktop:min-h-6 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--color-focus-ring)] ${verified ? 'text-[var(--color-success-text)]' : 'text-[var(--color-warning-text)]'}`}
              title="Integritätsdetails auf der Seite Über das Projekt"
            >
              <IconShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {verified ? 'Verifiziert' : 'Nicht verifiziert'}
            </Link>
          )}
        </div>
        <div className="basis-full min-w-0 -mx-2 flex flex-wrap items-center sm:gap-x-1 desktop:mx-0 desktop:gap-x-3 desktop:ml-auto desktop:basis-auto desktop:flex-nowrap desktop:justify-end">
          <span aria-hidden="true" className="hidden text-[var(--color-text-muted)] desktop:inline">·</span>
          {secondaryFooterLinks.map(({ to, label }) => (
            <Link key={to} to={to} className={secondaryLinkClass}>
              {label}
            </Link>
          ))}
        </div>
      </div>
    </footer>
  );
}
