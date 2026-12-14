import { RentabilidadError, sourceHash } from './types';

/** Membership explicitly approved by Víctor for PR25. Not a provider assignment,
 * customer merge or financial input; each group replaces, never adds to its members.
 * Business customer codes were revalidated against Production's restored native
 * invoices/contracts on 14 December 2026. Names are labels, never a matching rule. */
export const PR25_COMPANY_GROUPS = Object.freeze([
  { key: 'grupo-picber', name: 'Grupo Picber', clientCodes: ['10100', '7', '8'] },
  { key: 'lodeal', name: 'Bernegal / Lodeal Green Energy', clientCodes: ['16'] },
]);
export const PR25_COMPANY_GROUPS_HASH = sourceHash(PR25_COMPANY_GROUPS);
export function validatePr25CompanyGroups(candidates: readonly { clientCode: string }[]) {
  const present = new Set(candidates.map(c => c.clientCode));
  const used = new Set<string>();
  return PR25_COMPANY_GROUPS.map(group => {
    for (const code of group.clientCodes) {
      if (!present.has(code) || used.has(code)) throw new RentabilidadError('RECONCILIATION_GROUP_MEMBERSHIP_UNPROVEN', 409);
      used.add(code);
    }
    return { key: group.key, name: group.name, clientCodes: [...group.clientCodes] };
  });
}
