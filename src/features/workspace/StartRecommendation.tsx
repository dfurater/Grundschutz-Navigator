/** Startempfehlung nach BSI-Standard 300-1 § 2.6: Hinweis bei Vorlage und Anzeige der Reihenfolge, ohne Sperrwirkung. */
export function StartRecommendation() {
  return <div className="rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-subtle)] p-3 text-sm">
    <p className="font-semibold">Empfehlung für die erstmalige ISMS-Implementierung</p>
    <p className="mt-1 text-[var(--color-text-secondary)]">
      Beginnen Sie mit dem wichtigsten Geschäftsprozess der höchsten Schutzbedarfskategorie. Bei mehreren Prozessen dieser Kategorie wählt die
      Institutionsleitung grundsätzlich den wichtigsten; sukzessive sind alle Prozesse des Anwendungsbereichs zu untersuchen. Die Empfehlung sperrt nichts.
    </p>
  </div>;
}
