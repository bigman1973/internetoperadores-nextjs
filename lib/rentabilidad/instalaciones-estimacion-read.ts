import { RentabilidadError } from './types';
import { INSTALLATION_ESTIMATE_KEY, installationRuleSchema, type InstallationRuleVersion } from './instalaciones-estimacion';
import { validateInstallationHistory, installationVersionsTable, type InstallationEnvironment, type InstallationVersionRow, type InstallationQuery } from './instalaciones-persistencia';
export const INSTALLATION_RULE_POLICY='installation-estimate-20261205-v1';
/** Caller-supplied native transaction only. Exclusive installations ledger: no client or writes. */
export async function readInstallationRules(query:InstallationQuery,environment:InstallationEnvironment='PRODUCTION'):Promise<(InstallationRuleVersion & {hash:string})[]> {
  const table=installationVersionsTable(environment);
  const rows:InstallationVersionRow[]=[];
  for(let offset=0;offset<100000;offset+=500){
    const page=await query(`SELECT stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",payload FROM ${table} WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT 500 OFFSET ${offset}`, [INSTALLATION_ESTIMATE_KEY]);
    rows.push(...page);
    if(page.length===500)continue;
    validateInstallationHistory(rows,'INSTALLATION_ESTIMATE_HISTORY_INVALID',environment);
    return rows.map(r=>{
      try {
        if(r.key!==INSTALLATION_ESTIMATE_KEY||r.payload.policy!==INSTALLATION_RULE_POLICY
          || environment==='PRODUCTION' && !Object.hasOwn(r.payload,'sourceFingerprint')
          || !/^[a-f0-9]{64}$/.test(r.payload.simulationToken)
          || 'sourceFingerprint' in r.payload && !/^[a-f0-9]{64}$/.test(r.payload.sourceFingerprint))throw Error('INVALID_POLICY');
        const config=installationRuleSchema.parse(r.payload.config);
        return {...config,version:r.version,hash:r.hash,actorId:r.actorId,createdAt:new Date(r.createdAt).toISOString()};
      } catch {throw new RentabilidadError('INSTALLATION_ESTIMATE_HISTORY_INVALID',409);}
    });
  }
  throw new RentabilidadError('INSTALLATION_ESTIMATE_HISTORY_INCOMPLETE',409);
}
