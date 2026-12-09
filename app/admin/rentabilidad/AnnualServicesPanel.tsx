'use client';
import type { AnnualServicesDTO } from '@/lib/rentabilidad/annual-services';
export interface AnnualServicesPanelProps {services:AnnualServicesDTO|AnnualServicesDTO[]; className?:string}
const currencies={EUR:new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}),USD:new Intl.NumberFormat('es-ES',{style:'currency',currency:'USD'})};
function money(value:number|null,currency:'EUR'|'USD'|null='EUR'):string {
  if(value===null||!Number.isFinite(value))return '—';
  return currency===null?`${value.toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2})} · moneda no acreditada`:currencies[currency].format(value);
}
const date=(value:string)=>new Date(`${value}T00:00:00Z`).toLocaleDateString('es-ES');
const pct=(value:number|null)=>value===null?'—':`${value.toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2})} %`;
export default function AnnualServicesPanel({services,className=''}:AnnualServicesPanelProps){
 const entries=Array.isArray(services)?services:[services];
 return <section className={`panel ${className}`} aria-label="Servicio anual · TV streaming (Dacast)">
  {entries.map(service=><article key={service.controls.sourceHash}>
   <h2>Servicio anual · TV streaming (Dacast)</h2>
   <p className="help">Cliente {service.customer.businessCode} · contratos 4922 y 4923. Referencia anual no aditiva: venta y coste de licencia en octubre, sin mensualizar. Los productos no se han reclasificado.</p>
   {service.controls.financialProjectionApplied&&<p>Corrección aplicada en la proyección de staging. Esta tarjeta no vuelve a sumar la venta ni el coste a los bloques.</p>}
   <div className="tablewrap"><table aria-label="Plan anual de TV streaming"><thead><tr><th>Concepto</th><th className="n">Venta</th><th className="n">Coste de licencia asociado</th><th className="n">Margen antes de otros costes</th></tr></thead><tbody>
    <tr><th scope="row">Licencia anual · Nº 4922</th><td className="n">{money(service.plan.license)}</td><td className="n">{money(service.contracts[0]?.costAmount??null)} · {service.contracts[0]?.costState??'PENDIENTE'}</td><td className="n">{money(service.contracts[0]?.marginBeforeOtherCosts??null)} · {pct(service.contracts[0]?.marginPctBeforeOtherCosts??null)}</td></tr>
    <tr><th scope="row">Cuotas mensuales · Nº 4923</th><td className="n">12 × 100 € = {money(service.plan.support)}</td><td className="n">Otros costes pendientes</td><td className="n">—</td></tr>
    <tr className="tot"><th scope="row">Plan anual de venta</th><td className="n">{money(service.plan.total)}</td><td className="n">{money(service.contracts[0]?.costAmount??null)} · {service.contracts[0]?.costState??'PENDIENTE'}</td><td className="n">{money(service.plan.marginBeforeOtherCosts)} · {pct(service.plan.marginPctBeforeOtherCosts)}</td></tr>
   </tbody></table></div>
   <p className="small muted">Plan anual, no facturación realizada del ciclo. El margen indicado sólo descuenta la licencia; no incluye Templus, personal ni otros costes del soporte.</p>
   {service.costConfirmation&&<p>Coste REAL de octubre 2026, confirmado por Víctor el 09/12 a las 23:22: Dacast {money(service.costConfirmation.serviceAmount)} + comisión {money(service.costConfirmation.commissionAmount)} = {money(service.costConfirmation.amount)}. Comisión incluida una sola vez.</p>}
   <details className="fold"><summary>Facturas de venta y cargo Dacast</summary><div className="foldbody">
    <div className="tablewrap"><table aria-label="Venta declarada y cabeceras verificadas"><thead><tr><th>Factura</th><th>Contrato</th><th>Mes</th><th className="n">Base atribuida</th><th>Origen</th></tr></thead><tbody>{service.lines.map(line=><tr key={`${line.invoiceNumber}:${line.contractCode}`}><td>{line.invoiceNumber}</td><td>Nº {line.contractCode}</td><td>{line.month}</td><td className="n">{money(line.amount)}</td><td className="small">Cabecera verificada · reparto declarado por Víctor</td></tr>)}</tbody></table></div>
    {service.invoices.map(invoice=><p key={invoice.id}><strong>Factura proveedor {invoice.number}</strong> · {date(invoice.date)} · {money(invoice.amount,invoice.currency)}. {invoice.source==='NATIVE'?'Documento nativo conservado.':'Declarada por Víctor.'} {invoice.periodStart&&invoice.periodEnd&&<>Vigencia {date(invoice.periodStart)}–{date(invoice.periodEnd)}. </>}<span className="small">{invoice.identityNote}</span></p>)}
    {service.charges.length?service.charges.map(charge=><p key={charge.id}><strong>Cargo almacenado: {money(charge.amount)}</strong> · fecha valor {date(charge.valueDate)}, operación {date(charge.operationDate)}. {charge.assignment==='REAL'?'Coste del servicio confirmado por Víctor.':'Asociación a la licencia ESTIMADA.'} Sin vínculo de factura ni conciliación añadida por esta confirmación. {charge.commissionMentioned!==null&&<>La comisión de {money(charge.commissionMentioned)} está incluida y no se añade otra vez.</>}</p>):<p>{service.costConfirmation?'Coste confirmado por Víctor; cargo nativo no disponible en esta lectura.':'Coste en euros pendiente: no hay cargo nativo acreditado para esta referencia.'}</p>}
   </div></details>
   <details className="fold"><summary>Red propia · participación de Templus del mes {service.selectedMonth}</summary><div className="foldbody">{service.contracts.map(contract=><p key={contract.contractCode}>Contrato {contract.contractCode}: {money(contract.templus.amount)} · {contract.templus.state==='ESTIMADO'?'estimado':'pendiente'}. {contract.templus.note}</p>)}<p className="small">La matriz sólo marca Templus, sin Mb ni IP. No hay evidencia técnica de uso de red para retirar esta participación.</p></div></details>
   <h3>Renovación: {date(service.renewal.renewalDate)}</h3><p>Próxima factura de licencia al cliente: octubre 2027. Vigencia declarada: 26/10/2026–26/10/2027.</p>
   <details className="fold"><summary>Inventario para la alarma de licencias pendiente del roadmap</summary><div className="foldbody">{service.renewal.inventory.map(item=><p key={item.days}>Aviso de {item.days} días: {date(item.targetDate)}.</p>)}<p className="small">Sin automatización, correos ni alarma ejecutada.</p></div></details>
  </article>)}
 </section>;
}
