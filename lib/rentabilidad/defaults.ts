const rule=(key:string,proveedorNombre:string,productoId:string,method='INGRESO',period='MES',extra:any={})=>({key:`cost-initial:${key}`,type:'costRule',proveedorNombre,productoId,method,period,priority:10,active:true,source:'ENCARGO_20261124',...extra});
/** Rules encode the approved allocation policy, not private source amounts. */
export const INITIAL_COST_RULES=[
  rule('cogent','Cogent','RED_PROPIA','MB'),
  rule('templus','Templus','RED_PROPIA','MB'),
  rule('xoc','XOC','RED_PROPIA','MB'),
  rule('ripe','RIPE','RED_PROPIA','MB','ANUAL'),
  rule('decix','DE-CIX','RED_PROPIA','MB'),
  rule('telefonica','Telefónica de España','TELEFONICA'),
  rule('telefonica-moviles','Telefónica Móviles','TELEFONICA'),
  rule('td-draxton','Telefónica de España','DRAXTON_TELECO','DIRECTA','MES',{invoicePattern:'TD',priority:100}),
  rule('va-draxton','Telefónica','DRAXTON_TELECO','DIRECTA','BIMESTRAL_VENCIDO',{invoicePattern:'VA',priority:100}),
  rule('aire','Aire Networks','AIRE'),
  rule('xfera','Xfera','XFERA'),
  rule('cablemovil','Cablemovil','XFERA'),
  rule('wildix','Wildix','WILDIX','DIRECTA'),
  rule('wildix-anual2703','Wildix','WILDIX','DIRECTA','ANUAL',{invoicePattern:'2703',priority:100}),
  rule('workspace','Google','GOOGLE_WORKSPACE'),
  rule('cloud101','Cloud 101','CLOUD_101'),
  rule('acens','Acens','ACENS'),
  rule('telefonica-soluciones','Telefónica Soluciones','ACENS'),
  rule('panda-acens','Acens','ACENS','INGRESO','ANUAL',{conceptPattern:'Panda',priority:100}),
  rule('panda-telefonica','Telefónica Soluciones','ACENS','INGRESO','ANUAL',{conceptPattern:'Panda',priority:100}),
  rule('starlink','Starlink','STARLINK'),
  rule('adamo','Adamo','ADAMO'),
  rule('dacast','Dacast','DACAST','INGRESO','ANUAL'),
  rule('nominalia','Nominalia','DOMINIOS'),
  rule('west-telco','West Telco','ZOOM'),
  rule('sheetgo','Sheetgo','SHEETGO','INGRESO','ANUAL'),
];

/**
 * Encargo Víctor 04/12, sólo STAGING: Acens se cobra/paga mensual.
 * No modifica INITIAL_COST_RULES ni versiones ya guardadas. El consumidor debe
 * pasar además {approvedPolicy: STAGING_SERVICES_DEVENGO_POLICY} al motor.
 * Cobertura/licencia anual explícita se conserva como candidato independiente;
 * ni esta regla ni la palabra Panda acreditan importe fiscal o periodo real.
 */
export const STAGING_SERVICE_COST_RULES = INITIAL_COST_RULES.map(r =>
  r.productoId === 'ACENS' ? { ...r, period: 'MES', source: 'STAGING_VICTOR_20261204', billingMonths: 1 } : { ...r },
);
export { STAGING_SERVICES_DEVENGO_POLICY } from './devengo-servicios';
