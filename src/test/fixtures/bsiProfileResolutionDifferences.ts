// =============================================================================
// Registrierte Differenzen zwischen unserer Profile-Resolution und den
// BSI-resolved_catalog-Dokumenten (GSPP-291).
//
// Link-Einträge sind an den Registerstand gebunden (`state`: alter Pin oder
// Stand ab BSI #129, siehe `resolveSourceRegistry`), Positionseinträge an einen
// BSI-Snapshot; beide veralten mit jeder Rolling Publication. Sie liegen deshalb bewusst unter `src/` und nicht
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
    /** Registerstand nach `resolveSourceRegistry`: alter Pin oder Stand ab BSI #129. */
    readonly state: 'legacy' | 'current';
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

function linkDifferences(
  corpusKey: BsiCorpusDifference['corpusKey'],
  state: 'legacy' | 'current',
  controls: readonly (readonly [controlId: string, href: string, ...otherHrefs: string[]])[],
): BsiCorpusDifference[] {
  return controls.flatMap(([controlId, ...links]) =>
    links.map((href): BsiCorpusDifference => ({ corpusKey, controlId, member: 'links', state, href, reason: LINK_REASON })),
  );
}

/** Vollständiges, festes Differenzregister aus der Owner-Konfliktregel. */
export const BSI_PROFILE_RESOLUTION_DIFFERENCES: readonly BsiCorpusDifference[] = Object.freeze([
  ...linkDifferences('lieferkette', 'legacy', [
    ['DEV.4.3', '#TEST.3.1.8'],
    ['DEV.4.2', '#DET.5.10.1', '#TEST.3.1.2'],
    ['KONF.12.1', '#DEV.2.6.1'],
    ['DLS.4.1.2', '#BER.1.1'],
    ['BES.7.4.4.1', '#TEST.3.1.8'],
    ['BES.7.4.3', '#KONF.2.1', '#KONF.10.1'],
    ['BES.7.2', '#TEST.1.1'],
    ['BES.6.2.1', '#ASST.7.3.2'],
    ['BES.5.9.1', '#TEST.4.1'],
    ['BES.4.9', '#PERS.3.6.1'],
    ['BES.4.5', '#DEV.1.1', '#DEV.2.1'],
    ['ASST.5.6', '#SENS.8.6'],
  ]),
  { corpusKey: 'lieferkette', controlId: 'KONF.2.4.2', member: 'controls', position: 'end', snapshotCommitSha: 'dc44ea4fb5815ef84b941a8b5bcc4eaf363daf35', reason: ORDER_REASON },
  ...linkDifferences('diva', 'legacy', [
    ['BES.3.2', '#BES.1.3', '#DLS.3.5'],
    ['BES.3.3', '#DEV.4.2'],
    ['BES.4.2', '#BES.2.1'],
    ['TEST.3.1', '#DET.5.3'],
    ['TEST.3.1.11', '#DET.5.2'],
    ['TEST.4.1', '#BES.5.9.1'],
    ['SENS.1.1', '#PERS.4.2'],
    ['SENS.2.2', '#DET.2.1'],
    ['SENS.2.4', '#ASST.3.11', '#KONF.3.7'],
    ['SENS.2.8', '#DET.2.1.1', '#DET.2.1'],
    ['SENS.3.2', '#DET.6.2.2'],
    ['SENS.4.1', '#BER.7.5'],
    ['SENS.9.3', '#ASST.3.10'],
    ['SENS.10.3', '#REA.1.1'],
    ['BER.3.6', '#SENS.10.5'],
    ['BER.3.15', '#ASST.7.2'],
    ['BER.4.1.1', '#PERS.2.2'],
    ['BER.4.8', '#PERS.6.1', '#PERS.6.1.1'],
    ['BER.5.1', '#SENS.4.1.6'],
    ['BER.6.4', '#SENS.4.1.3'],
    ['DET.5.7', '#DET.5.6'],
    ['DET.5.10.1', '#DEV.4.2'],
    ['KONF.2.5', '#KONF.2.1'],
  ]),
  ...linkDifferences('wlan-gastnetze', 'legacy', [
    ['ARCH.2.4', '#ASST.2.1'],
    ['ARCH.4.1', '#DET.4.4', '#DET.3.1.2'],
    ['SENS.7.14', '#ASST.4.1'],
  ]),
  ...linkDifferences('lieferkette', 'current', [
    ['_bcf1c916-4509-4461-b9a7-08803a4e96b1', '#_1f0a8e0c-33cd-407a-9579-e2dcc6d46515'],
    ['_90462e6d-fc7a-4bf6-bffb-5f005d89aa7c', '#_1ab03687-f510-4fc1-86c1-484135aa354b', '#_c16e1dd2-8fa8-43db-83e9-32c6efd86d8e'],
    ['_ec083939-6e37-46be-978e-7b0c894ab768', '#_a0b61264-fa20-481e-8d7a-3b0e37cc0a80'],
    ['_a47e5549-802f-4d91-a69e-a537a813ba19', '#_1aa8319f-93fb-4236-991a-d799ab69e0c2'],
    ['_d0ba4d21-940d-4b06-b446-aeccfdb2b53a', '#_aeea856c-cbc3-47a2-bc60-56515be30f12'],
    ['_1421e376-1f13-4381-a30f-597ec113d205', '#_90b547d2-dd84-4344-8432-5ecf460cbcb6'],
    ['_17260753-9f50-4480-bfbc-226a362b0ab6', '#_8bd05aba-b395-43cf-a38e-f4e8656df7c4', '#_23571325-0e60-4d28-96e1-ed57f794f790'],
    ['_f89b0154-ccb8-401f-b352-9135e685a4e7', '#_ab876d7f-a36e-4efe-94b3-d62af35b3ca8'],
    ['_3449b68e-a78f-4090-9092-6e1a65dd7c2a', '#_16d497ce-da97-4c76-89a6-33f53a71d381'],
    ['_1aec3d83-b204-4999-88f5-abf1e140a925', '#_90b547d2-dd84-4344-8432-5ecf460cbcb6'],
    ['_4d47147b-84cb-49c4-b1ce-286eb13fc667', '#_019ea9a4-70dd-4e10-adfa-37467144aca3'],
    ['_4cf4ca7f-0b09-4777-83dc-5569c8e08f63', '#_467ae9d3-922b-44eb-9527-d617416e5330'],
    ['_54b5a504-5b17-4fea-8514-079d99eb0102', '#_681afb8d-1864-4d86-9e69-3ecd9c14fbb8', '#_62e5ccc6-411b-45e0-8cd8-5a1d38f5ee7b'],
    ['_5b695087-3a35-441a-b8c9-9937a681a996', '#_ab876d7f-a36e-4efe-94b3-d62af35b3ca8'],
  ]),
  ...linkDifferences('diva', 'current', [
    ['_bcf1c916-4509-4461-b9a7-08803a4e96b1', '#_1f0a8e0c-33cd-407a-9579-e2dcc6d46515'],
    ['_e4372d08-b798-49df-8e75-54175fa81d60', '#_6fa4659a-8472-4d26-9f3b-a3edfa412a8c', '#_2e782e35-d708-49c3-b022-76616ae204be'],
    ['_3f92f682-56ae-447b-996e-a4b5f4bd8963', '#_d02f25dc-07c0-4470-a43d-31d34bcf5af4', '#_b2b77218-8ec2-415d-8f12-06c7f4cb3f7a'],
    ['_4bcaa246-3ee4-4d39-9998-d9ce1f5faf44', '#_54b5a504-5b17-4fea-8514-079d99eb0102'],
    ['_91319f26-75c0-476c-b544-aedd4dbf6e14', '#_0c2aa136-750b-4213-aa8a-1911537934e6'],
    ['_2edf4a68-0d86-4da9-ada4-9939c2508f2c', '#_7f84ed26-e585-402f-bc0e-40904319cfc8'],
    ['_d994f7fa-1271-4563-9fc5-e3189fb362b7', '#_f7550d0a-cf51-4586-a4e8-0c3831a10a79'],
    ['_1aa8319f-93fb-4236-991a-d799ab69e0c2', '#_a47e5549-802f-4d91-a69e-a537a813ba19'],
    ['_445eea0b-00dd-46b6-88f1-6fc12c56335b', '#_f5c0d014-bafa-4672-ad7d-fdb1fb16f3c4'],
    ['_08dde2c0-4676-493f-bf6f-71453113b852', '#_d1646dc3-5cdb-44a5-999a-d41785bdd34b'],
    ['_1ca19eb8-f4a2-42b5-85f1-ce96fce606bf', '#_65e6f130-1000-47a4-a551-386d23f6f188', '#_e699dfd7-ecc7-4ca6-bce8-3cd1ba44804d'],
    ['_fd77e4dd-401d-4b06-a297-bfeded7d53ef', '#_89191db5-45b5-4e35-91b6-eb277d2427ac', '#_d1646dc3-5cdb-44a5-999a-d41785bdd34b'],
    ['_fbe194d0-d93c-4fdd-ab18-33df5558e8db', '#_51911fce-93f1-455a-b690-d5ddc90c9129'],
    ['_fbdb73ce-38c5-466f-84a3-218a7d73eda9', '#_426ad852-4455-43a4-b4ff-795ee2caa47b'],
    ['_65a6dd9c-baab-49b8-8d28-ee4cab5b52a9', '#_52eee4a3-f5cf-444d-ad0c-9c83c693481b'],
    ['_019ea9a4-70dd-4e10-adfa-37467144aca3', '#_1b647d38-5403-4e4d-8f28-ab4160cad840', '#_eaee617b-d2db-48b3-8042-67098ad56bc5'],
    ['_4791c533-f811-48cf-9957-6e1d438028f5', '#_888c76ab-d8f0-42ff-a791-8a31f17f6ad0'],
    ['_04d6a7fe-9e5a-424b-b647-3e95ce943ce9', '#_2574ffa3-fa96-4eed-8a9a-e67216d499d9'],
    ['_a9aa521b-e610-40ae-80d0-f1dd3b4ec47f', '#_75dd9995-57e7-4d64-aad3-8b1b0f6b57ea'],
    ['_4123f246-95b2-4785-9714-17a5e68462c5', '#_e105f038-c2ae-4411-b7bd-26d6b0188e5e'],
    ['_12ab3443-67a1-4ecd-9177-d9547f62d27e', '#_3ad14c05-a8e1-45de-99bf-c3eecd11f3ae', '#_4954a1d6-d1b5-4e95-9d74-a697e6030a14'],
    ['_42e113c2-4f86-4e82-9785-67ac6eb9d43b', '#_b25f3f5e-0738-4794-b130-cc9a1e29084f'],
    ['_af5ba77a-8d77-4a4f-8842-23ba9dedb829', '#_48c3a712-943d-403e-8e04-cfc11d92a387'],
    ['_4ae6245b-7608-4c82-94ca-6d8c4678d41f', '#_9e3e0ea2-689f-45a7-9895-d76e47362d9b'],
    ['_f0645a33-62db-46f5-9153-1ee8833eba34', '#_8b24b84d-8f41-4eb4-a471-453be0b2724c'],
    ['_8f64e735-9870-4a8d-8b7b-220b93baddba', '#_ff549367-0992-4b06-a2c0-246915632cb1'],
    ['_681afb8d-1864-4d86-9e69-3ecd9c14fbb8', '#_54b5a504-5b17-4fea-8514-079d99eb0102'],
    ['_f45e08b7-8f42-469a-aa22-63b93daba60e', '#_f4ae1960-680b-4ebe-8b71-3f88f7b841fc', '#_a0afaca3-947c-4b5b-8bc0-c29f623075e0'],
    ['_a37d5c17-d296-4810-ac13-4a15e7b40e97', '#_8bd05aba-b395-43cf-a38e-f4e8656df7c4'],
  ]),
  ...linkDifferences('wlan-gastnetze', 'current', [
    ['_7b2381fe-9617-4b2a-a8da-7972b81a3909', '#_c07f7e22-1641-41e2-a29c-f1180ff9f601'],
    ['_9ec9762e-c115-4e56-8b45-b88a872f47ce', '#_a71bbf22-4b3a-41d0-8ec8-6de7a9790040', '#_e7d500ff-393c-4c14-baed-c87b676efe5c'],
    ['_007d7888-bcc0-4595-b448-f178962c609f', '#_ddfc1b03-9014-4317-a7bb-09980b234457'],
  ]),
]);

// Der Korpuslauf entfernt auf beiden Seiten volatile Felder und wendet die
// registrierte Rekonziliation auf das Resolver-Ergebnis an. Er berechnet je
// einen SHA-256-Wert aus der kanonischen Form des Resolver-Ergebnisses und des Katalogs.
//
// Ein Eintrag ist an Katalog, beide Vergleichshashes und die SHA-256-Werte aller
// Eingabedokumente gebunden (steuerndes Profil, aufgelöste Quellkataloge,
// veröffentlichter BSI-Katalog), nicht an den BSI-Snapshot. Ein neuer Snapshot
// ohne Änderung dieser Bytes nutzt die Ausnahme weiter. Jede Byteänderung an
// einem Eingabedokument verwirft sie, ebenso jede Änderung am Resolver-Ergebnis
// außerhalb der volatilen Felder, die der Korpuslauf vor dem Hashen entfernt.
// `firstObservedSnapshot` dokumentiert nur die Herkunft und wird nicht geprüft.
export const BSI_PROFILE_RESOLUTION_DIGESTS = [
  {
    corpusKey: 'diva',
    firstObservedSnapshot: '685defc38c3ecbe5534bee922244c4b105c7d218',
    inputSha256: {
      'catalog-diva': '2571a77c5e72b0b0566d84915356645e4aa6f6027362636b230792e5719ce1e6',
      'catalog-source-gspp-methodik': '371166361de7a169810730de07e3fdc76a9c9752838e684e204d5d274f7415ec',
      'control-layer-diva-sources-profiles-diva-profile': '024ead22766e2e20eade5da6832a68e23526dbbc5400112561a26b0199717a1d',
      'control-layer-kernel-bsi-stand-der-technik-kernel-catalog': 'f8d2b6081fbf2bec93e965b812b8cfd331989cd5e8d9f30fd5bd4fba0594dafa',
    },
    // Zusätzliche oder geänderte Labels und BES.5.10.3.1 im veröffentlichten DIVA-Katalog.
    // DIVA-Differenz: https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/issues/73#issuecomment-7517978085
    actualSha256: 'b01a55f483bd8b055f3afc73cb4e05588da7e93189c8ead4738a5194701c5be7',
    expectedSha256: 'c9aee1f082eff596f342c22428b511958fb1e76e5d0f5d60c17f02825fd880d5',
  },
  {
    corpusKey: 'wlan-gastnetze',
    firstObservedSnapshot: '685defc38c3ecbe5534bee922244c4b105c7d218',
    inputSha256: {
      'catalog-wlan-gastnetze': '27efd35ccd7a4f0f59249313dbfaa99f256ad9387a40c0d33e19841774bd0515',
      'control-layer-kernel-bsi-stand-der-technik-kernel-catalog': 'f8d2b6081fbf2bec93e965b812b8cfd331989cd5e8d9f30fd5bd4fba0594dafa',
      'control-layer-wlan-einzelplatz-und-gastnetze-sources-profiles-wlan-einzelplatz-und-gastnetze-profile': '15e6de816db410cde061098b132aa6d7960cfef9aaf8db02d089a99a49b0d707',
    },
    // Basis für 37 Positionslabels: UUID-basierte Gruppen-ID im Resolver,
    // Gruppenlabel WLAN.n im veröffentlichten Katalog.
    actualSha256: '287730abb925073683410ca28ab69bb07b9aea314a18393a63a767642dd34d03',
    expectedSha256: '006ad4135782fb01a3562ad722ba84ce03a4b89a39e14de87ab2ff3c91b8ca6b',
  },
  {
    corpusKey: 'diva',
    firstObservedSnapshot: '6d4a2b8b9cd9764ae8d7ddb94986758ed3cfaca5',
    inputSha256: {
      'catalog-diva': '19e54d62e7a8b7a812f079ef2ef4d9e8fe5b398840abf2858304780203270470',
      'catalog-source-gspp-methodik': 'a11a13b3779d5c71d861286f1c0b155a0d37c8918a39752b61c2bc507e58aaa0',
      'control-layer-diva-sources-profiles-diva-profile': '7ef16ebff848dc467d88e545e2e84229e07212336e5df776dd3be27fb65f4312',
      'control-layer-kernel-bsi-stand-der-technik-kernel-catalog': 'f8fb125941d73ecda749a3e37b1244d22ee3a45ef6e5bcaad5e19c81944d60aa',
    },
    // Geänderte Labels und das Kind-Control BES.4.2.3.1 (`_ebc08e41-…`) im
    // veröffentlichten DIVA-Katalog; das Profil wählt den Elternteil mit
    // `with-child-controls: no`.
    actualSha256: 'cd6cdf1c124aafdbb972550ef5387f4b865faf2edb28a37f252c497f8195f6b9',
    expectedSha256: 'c1a7fbeeba853bf7987383c23c2189b6a49c073ab660b168b745209eee370a42',
  },
  {
    corpusKey: 'wlan-gastnetze',
    firstObservedSnapshot: '6d4a2b8b9cd9764ae8d7ddb94986758ed3cfaca5',
    inputSha256: {
      'catalog-wlan-gastnetze': 'c99a4b70b52685f995489db45af5c5954fac745b537b5603eda45613168103ae',
      'control-layer-kernel-bsi-stand-der-technik-kernel-catalog': 'f8fb125941d73ecda749a3e37b1244d22ee3a45ef6e5bcaad5e19c81944d60aa',
      'control-layer-wlan-personal-und-gastnetze-sources-profiles-wlan-personal-und-gastnetze-profile': 'c844809a9f901ccf0360b1add3a135353ea3b8e8d15356d129031aff5c4fdb12',
    },
    // Positionslabels: UUID-basierte Gruppen-ID plus Quelllabel im Resolver,
    // Gruppenlabel WLAN.n im veröffentlichten Katalog.
    actualSha256: '8ae9b2e7cf837980d2d6c0b776fe98bbd78e0600a20a3f9dcb1fc36615361d0e',
    expectedSha256: 'f07acc3c588b2b507753b98f8d24524a7f19cfc1841eafcd371d079050c0095f',
  },
] as const;
