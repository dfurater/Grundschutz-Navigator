#!/usr/bin/env node

/*
 * Entscheidet, ob die SonarQube-Analyse in diesem Lauf ausgeführt werden kann.
 *
 * Der Guard sieht den Tokenwert bewusst nie, sondern nur das Ergebnis des
 * Vergleichs `secrets.SONAR_CI != ''` als `SONAR_TOKEN_AVAILABLE`. Bei einem
 * Pull Request aus diesem Repository stammt dieses Skript wie die
 * Workflow-Datei selbst aus dem PR-Head; ein Beitragender koennte es also
 * aendern. Mit dem Token in der Prozessumgebung liesse es sich damit
 * auslesen — ohne ihn bleibt der geheime Wert allein beim gepinnten
 * Scanner-Schritt, der kein Repository-Code ist.
 *
 * Der Workflow beschränkt den Scanner auf PRs aus dem eigenen Repository. Ohne Gate-Nachweis blockiert validate den Code-PR.
 * Im eigenen Repository und auf dem Push-Pfad ist ein Token erforderlich.
 */

import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MISSING_TOKEN_MESSAGE =
  'Secret SONAR_CI ist in diesem Lauf nicht verfuegbar. Bei Dependabot-Laeufen muss das Token zusaetzlich unter Settings > Secrets and variables > Dependabot hinterlegt sein.';

export const FORK_SKIP_MESSAGE =
  'Fork-Beitrag: SonarQube-Analyse uebersprungen. Ohne Gate-Nachweis blockiert validate den Code-PR.';

export class SonarTokenGuardError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SonarTokenGuardError';
  }
}

/**
 * @param {{ tokenAvailable?: string, isFork?: string }} input
 * @returns {{ available: boolean, notice?: string }}
 */
export function resolveAnalysisAvailability({ tokenAvailable, isFork }) {
  if (tokenAvailable === 'true') return { available: true };
  if (isFork === 'true') return { available: false, notice: FORK_SKIP_MESSAGE };
  throw new SonarTokenGuardError(MISSING_TOKEN_MESSAGE);
}

function main() {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    throw new SonarTokenGuardError(
      'GITHUB_OUTPUT ist nicht gesetzt; der Guard kann sein Ergebnis nicht weitergeben.',
    );
  }

  const result = resolveAnalysisAvailability({
    tokenAvailable: process.env.SONAR_TOKEN_AVAILABLE,
    isFork: process.env.IS_FORK,
  });

  appendFileSync(outputPath, `available=${result.available}\n`, 'utf8');
  if (result.notice) {
    console.log(`::notice::${result.notice}`);
  }
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  try {
    main();
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : MISSING_TOKEN_MESSAGE}`);
    process.exitCode = 1;
  }
}
