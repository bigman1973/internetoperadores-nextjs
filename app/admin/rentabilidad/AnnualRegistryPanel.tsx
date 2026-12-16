'use client';
import type { AnnualYearView } from '@/lib/rentabilidad/classification-anuales';

const money = (cents: number | null | undefined, currency = 'EUR') => cents == null ? 'Pendiente' : new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(cents / 100);
/** Annual declarations are a non-additive reference, not a second financial ledger. */
export default function AnnualRegistryPanel({ registry, contractCodes }: { registry: AnnualYearView; contractCodes?: string[] }) {
  const records = registry.records.filter(r => !contractCodes || contractCodes.includes(r.contractCode));
  if (!records.length) return null;
  return <details className="fold"><summary>Servicios anuales · ver año completo {registry.year}</summary><div className="foldbody">
    <p className="help">Venta y coste anual declarados, una sola vez. Esta referencia no se suma a los meses, productos ni bloques y no sustituye las facturas nativas.</p>
    <div className="tablewrap"><table aria-label="Servicios anuales declarados"><thead><tr><th>Servicio / contrato</th><th>Vigencia</th><th className="n">Venta anual</th><th className="n">Coste anual</th></tr></thead><tbody>
      {records.map(r => <tr key={r.id}><td>{r.product} · Nº {r.contractCode}{r.quantity != null && <div className="small">{r.quantity} licencias · importes totales, sin multiplicar</div>}</td><td>{r.window ? `${r.window.start} – ${r.window.end}` : 'Vigencia pendiente'}</td><td className="n">{money(r.annualSale?.amountCents)}</td><td className="n">{money(r.annualCost?.amountCents)}</td></tr>)}
    </tbody></table></div>
    {records.map(r => <article key={`${r.id}:evidence`} className="small">
      <strong>{r.product} · Nº {r.contractCode}</strong>
      {r.documentDeclaration && <p>Factura {r.documentDeclaration.number}{r.documentDeclaration.purchaseMonth && ` · compra ${r.documentDeclaration.purchaseMonth}`}{r.documentDeclaration.originalAmountCents != null && r.documentDeclaration.originalCurrency && ` · original ${money(r.documentDeclaration.originalAmountCents, r.documentDeclaration.originalCurrency)}`}. Documento original conservado.</p>}
      {r.product === 'Sheetgo' && <p>Contravalor del cargo bancario confirmado por Víctor: {money(r.annualCost?.amountCents)} · 09/07/2026 · SHEETGO.COM · Caixa Guissona · tarjeta ·4108 · sin IVA. Lista 944,85 USD, descuento distribuidor 50 %. Factura original 472,42 USD; fecha documental 13/07 conservada. No se ha creado ni confirmado un vínculo bancario.</p>}
      {r.excludedDocumentNumbers.length > 0 && <p>Documentos no imputados: {r.excludedDocumentNumbers.join(', ')} · no pagados; se conservan.</p>}
      {r.exactPurchaseReference?.currentPlacement === 'GROUP_STRUCTURE' && <p>Compra existente pendiente en estructura. La referencia anual no vuelve a sumar su coste ni realiza una asignación automática.</p>}
      {r.product === 'Wildix Borges' && <p>Coste anual pendiente. El estimado mensual no se multiplica por doce.</p>}
    </article>)}
  </div></details>;
}
