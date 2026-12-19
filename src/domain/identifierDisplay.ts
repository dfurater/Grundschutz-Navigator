import { classifyQuery } from '@/domain/identifierQuery';
import type { Catalog, Control, ControlLink, Practice, Topic } from '@/domain/models';

/**
 * `_<UUID>`: OSCAL-Token beginnen mit einem Buchstaben oder `_`, eine UUID kann mit einer Ziffer beginnen.
 * Quelle: `TokenDatatype` im NIST-Release https://github.com/usnistgov/OSCAL/releases/tag/v1.2.2, hier
 * `schemas/oscal/v1.2.2/oscal_catalog_schema.json`.
 */
export function isUuidBasedId(id: string): boolean {
  return classifyQuery(id.replace(/^_/, '')) === 'identifier';
}

/** Anzeigekennung eines Controls: das OSCAL-Prop `label`, ersatzweise die ID. */
export function controlDisplayId(control: Pick<Control, 'id' | 'label'>): string {
  return control.label ?? control.id;
}

/** Anzeigekennung des Ziel-Controls einer Verknüpfung. */
export function linkTargetDisplayId(link: Pick<ControlLink, 'targetId' | 'targetLabel'>): string {
  return link.targetLabel ?? link.targetId;
}

/**
 * Anzeigekennung einer Gruppe und zugleich ihr Adresssegment: die ID, bei einer UUID-basierten ID das Label.
 * Das Label allein ist nicht eindeutig, das Thema `GC.1` kann das Label `1` tragen.
 */
export function groupDisplayId(group: { id: string; label: string }): string;
export function groupDisplayId(group: Pick<Practice | Topic, 'id' | 'label'>): string | undefined;
export function groupDisplayId(group: Pick<Practice | Topic, 'id' | 'label'>): string | undefined {
  return group.id !== undefined && isUuidBasedId(group.id) ? group.label : group.id;
}

/**
 * Praktik oder Thema zu einem Adresssegment: zuerst über die Anzeigekennung, dann über die ID.
 * Doppelte Anzeigekennungen werden nicht ausgeliefert, `listSeoRouteMetadata` bricht den Produktions-Build ab.
 */
export function findGroupByRouteId(
  catalog: Pick<Catalog, 'practices'>,
  routeId: string,
): Practice | Topic | undefined {
  const groups = catalog.practices.flatMap((practice) => [practice, ...practice.topics]);
  return groups.find((group) => groupDisplayId(group) === routeId)
    ?? groups.find((group) => group.id === routeId);
}
