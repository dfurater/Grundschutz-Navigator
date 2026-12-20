import { resolveSourceRegistry, SOURCE_REGISTRY } from '@/domain/sourceRegistry';

/** Bindet öffentliche Dokumente an das Register ihres BSI-Stands. */
export function workspaceSource(artifactKey: string, sourceCommit?: string) {
  if (sourceCommit !== undefined && !/^[0-9a-f]{40}$/.test(sourceCommit)) return undefined;
  const registry = sourceCommit === undefined ? SOURCE_REGISTRY : resolveSourceRegistry(sourceCommit);
  const entry = registry.find(candidate => candidate.artifactKey === artifactKey);
  return entry?.kind === 'oscal' && entry.lifecycle === 'supported' ? entry : undefined;
}
