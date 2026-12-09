/** PR23: public navigation labels only. No allocation, policy mutation or IO.
 * An explicit matrix group always wins. The narrow legacy aliases describe the
 * validated PR22 access/IP/PBX rows; a tariff absent from the matrix stays unknown.
 */
export const RED_NETWORK_GROUPS = [
  'Acceso radio residencial', 'Acceso dedicado empresa', 'Direccionamiento IP',
  'Servidores y hosting', 'Hotspot', 'Telefonía IP',
] as const;
export type RedNetworkGroup = typeof RED_NETWORK_GROUPS[number] | string;
export interface RedNetworkClassificationRow { group: string; inOwnNetwork: boolean }
const canonical = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const radio = new Set(['PERDIU1', 'PERDIU2', 'PERDIU6', 'VOLIBRI10', 'VOLIBRI20', 'VOLIBRICOMUNITATS']);
const dedicated = new Set(['TRENCALOS12', 'TRENCALOS24', 'TRENCALOS30', 'TRENCALOS80', 'PINGUIDEDICADA4']);
export function redNetworkGroup(tariff: unknown, row: RedNetworkClassificationRow | null | undefined): RedNetworkGroup | null {
  if (!row || row.inOwnNetwork !== true || typeof row.group !== 'string' || !row.group.trim()) return null;
  const group = row.group.trim(), key = canonical(tariff);
  if (group === 'Acceso a Internet') {
    if (radio.has(key)) return 'Acceso radio residencial';
    if (dedicated.has(key)) return 'Acceso dedicado empresa';
  }
  if (group === 'Servicios IP') return 'Direccionamiento IP';
  if (group === 'Comunicaciones unificadas' && ['PBX', 'EXTENSIONIP'].includes(key)) return 'Telefonía IP';
  return group;
}
/** Requested groups remain selectable; additional explicit matrix groups are not
 * silently merged into one of them. DECT/non-network rows are excluded upstream.
 */
export function redNetworkGroupOptions(groups: readonly (string | null | undefined)[]): string[] {
  return [...RED_NETWORK_GROUPS, ...[...new Set(groups.filter((g): g is string => typeof g === 'string' && !!g.trim()))]
    .filter(g => !(RED_NETWORK_GROUPS as readonly string[]).includes(g)).sort((a, b) => a.localeCompare(b, 'es'))];
}
