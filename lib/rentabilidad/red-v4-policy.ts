import { canonicalRedComponentesConfig, redComponentesTariff, type RedComponentesConfig } from './red-componentes';

/** Assisted staging preparation only. Not a default matrix or a runtime override.
 * Víctor, 09/12/2026: keep each supplier pool, change only consumption attribution. */
export function prepareVictorRedV4(raw: RedComponentesConfig): RedComponentesConfig {
  const config = canonicalRedComponentesConfig(structuredClone(raw));
  if (config.effectiveFrom !== '2026-01') throw Error('RED_V4_EXPECTED_EFFECTIVE_MONTH');
  const required = ['SERVICIOSVARIOS', 'APHOTSPOT', 'WIFI4EU', 'MANTENIMIENTOSERVIDORDATA', 'INTERCONEXIONDEOPERADORXOC'];
  for (const tariff of required) if (!redComponentesTariff(config, tariff)) throw Error('RED_V4_REQUIRED_TARIFF');
  const ste = redComponentesTariff(config, 'SERVICIOSVARIOS')!;
  Object.assign(ste, { inOwnNetwork: true, review: false, templus: true, xoc: false, cogent: true, ripe: false, mb: 1000, ips: 0, templusWeight: 1, xocCircuits: 0 });
  const ap = redComponentesTariff(config, 'APHOTSPOT')!;
  Object.assign(ap, { inOwnNetwork: true, review: false, templus: true, xoc: false, cogent: false, ripe: false, mb: 0, ips: 0, templusWeight: 0.2, xocCircuits: 0 });
  // Explicit zero inputs plus saved v4 provenance accredit the exception. No
  // component is enabled: there is no artificial Templus/XOC/Cogent/RIPE charge.
  const wifi = redComponentesTariff(config, 'WIFI4EU')!;
  Object.assign(wifi, { inOwnNetwork: true, review: false, templus: false, xoc: false, cogent: false, ripe: false, mb: 0, ips: 0, templusWeight: 0, xocCircuits: 0 });
  const maintenance = redComponentesTariff(config, 'MANTENIMIENTOSERVIDORDATA')!;
  Object.assign(maintenance, { inOwnNetwork: false, review: true, templus: false, xoc: false, cogent: false, ripe: false });
  const interconnection = redComponentesTariff(config, 'INTERCONEXIONDEOPERADORXOC')!;
  if (!interconnection.templus || !interconnection.ripe || interconnection.templusWeight !== 0 || interconnection.ips !== 0 || interconnection.xoc || interconnection.cogent) throw Error('RED_V4_EXPECTED_VALIDATED_INTERCONNECTION_ZERO');
  return canonicalRedComponentesConfig(config);
}
