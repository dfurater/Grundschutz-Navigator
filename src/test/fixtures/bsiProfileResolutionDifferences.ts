// =============================================================================
// Registrierte Differenzen zwischen unserer Profile-Resolution und den
// BSI-resolved_catalog-Dokumenten (GSPP-291).
//
// Die Einträge sind an den getrackten BSI-Snapshot gebunden und veralten mit
// jeder Rolling Publication. Sie liegen deshalb bewusst unter `src/` und nicht
// beim auswertenden Skript: Eine Snapshot-Migration muss sie mitführen können,
// und der Guard-PR-Typ für manuelle Snapshot-Migrationen lässt als
// Begleitpfade positiv nur `src/**` und `docs/**` zu (GSPP-375, GSPP-376).
//
// Die Auswertungslogik bleibt in `scripts/profileResolutionCorpusOracle.ts` —
// hier stehen ausschließlich Daten.
// =============================================================================

export type BsiCorpusDifference =
  | {
    readonly corpusKey: 'lieferkette' | 'wlan' | 'diva' | 'wlan-gastnetze';
    readonly controlId: string;
    readonly member: 'links';
    readonly href: string;
    readonly reason: string;
  }
  | {
    readonly corpusKey: 'lieferkette' | 'wlan' | 'diva' | 'wlan-gastnetze';
    readonly controlId: string;
    readonly member: 'controls';
    readonly position: 'end';
    readonly snapshotCommitSha?: string;
    readonly reason: string;
  };

const LINK_REASON = 'BSI entfernt internen Fragment-Link; NIST-Orakel bewahrt ihn.';
const ORDER_REASON = 'BSI stellt hochgeleveltes Control ans Ende; NIST bewahrt die Quellposition des Ahnen.';

/** Vollständiges, festes Differenzregister aus der Owner-Konfliktregel. */
export const BSI_PROFILE_RESOLUTION_DIFFERENCES: readonly BsiCorpusDifference[] = Object.freeze([
  { corpusKey: 'lieferkette', controlId: 'DEV.4.3', member: 'links', href: '#TEST.3.1.8', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'DEV.4.2', member: 'links', href: '#DET.5.10.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'DEV.4.2', member: 'links', href: '#TEST.3.1.2', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'KONF.12.1', member: 'links', href: '#DEV.2.6.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'DLS.4.1.2', member: 'links', href: '#BER.1.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.7.4.4.1', member: 'links', href: '#TEST.3.1.8', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.7.4.3', member: 'links', href: '#KONF.2.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.7.4.3', member: 'links', href: '#KONF.10.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.7.2', member: 'links', href: '#TEST.1.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.6.2.1', member: 'links', href: '#ASST.7.3.2', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.5.9.1', member: 'links', href: '#TEST.4.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.4.9', member: 'links', href: '#PERS.3.6.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.4.5', member: 'links', href: '#DEV.1.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'BES.4.5', member: 'links', href: '#DEV.2.1', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'ASST.5.6', member: 'links', href: '#SENS.8.6', reason: LINK_REASON },
  { corpusKey: 'lieferkette', controlId: 'KONF.2.4.2', member: 'controls', position: 'end', snapshotCommitSha: 'dc44ea4fb5815ef84b941a8b5bcc4eaf363daf35', reason: ORDER_REASON },
  { corpusKey: 'diva', controlId: 'BES.3.2', member: 'links', href: '#BES.1.3', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BES.3.2', member: 'links', href: '#DLS.3.5', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BES.3.3', member: 'links', href: '#DEV.4.2', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BES.4.2', member: 'links', href: '#BES.2.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'TEST.3.1', member: 'links', href: '#DET.5.3', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'TEST.3.1.11', member: 'links', href: '#DET.5.2', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'TEST.4.1', member: 'links', href: '#BES.5.9.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.1.1', member: 'links', href: '#PERS.4.2', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.2.2', member: 'links', href: '#DET.2.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.2.4', member: 'links', href: '#ASST.3.11', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.2.4', member: 'links', href: '#KONF.3.7', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.2.8', member: 'links', href: '#DET.2.1.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.2.8', member: 'links', href: '#DET.2.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.3.2', member: 'links', href: '#DET.6.2.2', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.4.1', member: 'links', href: '#BER.7.5', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.9.3', member: 'links', href: '#ASST.3.10', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'SENS.10.3', member: 'links', href: '#REA.1.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BER.3.6', member: 'links', href: '#SENS.10.5', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BER.3.15', member: 'links', href: '#ASST.7.2', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BER.4.1.1', member: 'links', href: '#PERS.2.2', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BER.4.8', member: 'links', href: '#PERS.6.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BER.4.8', member: 'links', href: '#PERS.6.1.1', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BER.5.1', member: 'links', href: '#SENS.4.1.6', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'BER.6.4', member: 'links', href: '#SENS.4.1.3', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'DET.5.7', member: 'links', href: '#DET.5.6', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'DET.5.10.1', member: 'links', href: '#DEV.4.2', reason: LINK_REASON },
  { corpusKey: 'diva', controlId: 'KONF.2.5', member: 'links', href: '#KONF.2.1', reason: LINK_REASON },
  { corpusKey: 'wlan-gastnetze', controlId: 'ARCH.2.4', member: 'links', href: '#ASST.2.1', reason: LINK_REASON },
  { corpusKey: 'wlan-gastnetze', controlId: 'ARCH.4.1', member: 'links', href: '#DET.4.4', reason: LINK_REASON },
  { corpusKey: 'wlan-gastnetze', controlId: 'ARCH.4.1', member: 'links', href: '#DET.3.1.2', reason: LINK_REASON },
  { corpusKey: 'wlan-gastnetze', controlId: 'SENS.7.14', member: 'links', href: '#ASST.4.1', reason: LINK_REASON },
]);

// Der Korpuslauf entfernt auf beiden Seiten volatile Felder und wendet die
// registrierte Rekonziliation auf das Resolver-Ergebnis an. Er berechnet je
// einen SHA-256-Wert aus der kanonischen Form des Resolver-Ergebnisses und des Katalogs.
export const BSI_PROFILE_RESOLUTION_DIGESTS = [
  {
    snapshotCommitSha: '685defc38c3ecbe5534bee922244c4b105c7d218',
    corpusKey: 'diva',
    // Zusätzliche oder geänderte Labels und BES.5.10.3.1 im veröffentlichten DIVA-Katalog.
    // DIVA-Differenz: https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/issues/73#issuecomment-7517978085
    actualSha256: 'b01a55f483bd8b055f3afc73cb4e05588da7e93189c8ead4738a5194701c5be7',
    expectedSha256: 'c9aee1f082eff596f342c22428b511958fb1e76e5d0f5d60c17f02825fd880d5',
  },
  {
    snapshotCommitSha: '685defc38c3ecbe5534bee922244c4b105c7d218',
    corpusKey: 'wlan-gastnetze',
    // Basis für 37 Positionslabels: UUID-basierte Gruppen-ID im Resolver,
    // Gruppenlabel WLAN.n im veröffentlichten Katalog.
    actualSha256: '287730abb925073683410ca28ab69bb07b9aea314a18393a63a767642dd34d03',
    expectedSha256: '006ad4135782fb01a3562ad722ba84ce03a4b89a39e14de87ab2ff3c91b8ca6b',
  },
  {
    snapshotCommitSha: '4e3a78bb779956fb48074e3b09ed5cee4040685a',
    corpusKey: 'diva',
    // Unveränderte DIVA-Profil- und Katalogbytes gegenüber 685defc; dasselbe SHA-256-Paar.
    actualSha256: 'b01a55f483bd8b055f3afc73cb4e05588da7e93189c8ead4738a5194701c5be7',
    expectedSha256: 'c9aee1f082eff596f342c22428b511958fb1e76e5d0f5d60c17f02825fd880d5',
  },
  {
    snapshotCommitSha: '4e3a78bb779956fb48074e3b09ed5cee4040685a',
    corpusKey: 'wlan-gastnetze',
    // Unveränderte WLAN-Gastnetze-Profil- und Katalogbytes gegenüber 685defc; dasselbe SHA-256-Paar.
    actualSha256: '287730abb925073683410ca28ab69bb07b9aea314a18393a63a767642dd34d03',
    expectedSha256: '006ad4135782fb01a3562ad722ba84ce03a4b89a39e14de87ab2ff3c91b8ca6b',
  },
] as const;
