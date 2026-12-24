/** Identische Ziel- und Umfangsangabe für die Löschung aus Bestand und Verbundkopf. */
export function VerbundDeleteDetails({ name }: Readonly<{ name: string }>) {
  return (
    <>
      <p>Der Informationsverbund wird mit allen Dokumenten, Entwürfen und Verknüpfungen aus diesem Browser gelöscht. Das lässt sich nicht rückgängig machen. Bereits exportierte Dateien bleiben erhalten.</p>
      <p className="mt-3 text-[var(--color-text-primary)]">
        <strong className="font-semibold">Zu löschender Informationsverbund:</strong>
        <span className="block break-words">„{name}“</span>
      </p>
    </>
  );
}
