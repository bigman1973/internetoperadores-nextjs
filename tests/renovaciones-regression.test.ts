import assert from 'node:assert/strict'
import test from 'node:test'
import { construirInventario, type ContratoOrigen } from '../lib/renovaciones/inventario'
import { mismaIdentidadCliente } from '../lib/renovaciones/core'
import { leerFuentesRenovaciones, type RenovacionesQuery } from '../lib/renovaciones/store'
const c=(contrato:string,extra:Partial<ContratoOrigen>={}):ContratoOrigen=>({id:contrato,contrato,cliente:'Ajuntament de les Borges Blanques',clienteClave:'borges',nif:'P2507000D',producto:contrato==='4922'?'Dacast':'Google Workspace',proveedor:null,inicio:null,fin:null,periodicidad:'Trimestral',concepto:null,cantidad:null,venta:'999.99',fuente:'ISP de prueba',...extra})
for(const [label,b] of [['NIF contradictorio',{clienteClave:'borges',nif:'B99999999'}],['clave contradictoria',{clienteClave:'ajeno',nif:'P2507000D'}]] as const)test(`Identidad: ${label} no se admite aunque coincida el otro identificador`,()=>assert.equal(mismaIdentidadCliente(c('2553'),b),false))
test('Dacast conserva una venta ISP distinta de la referencia anual planificada',()=>{const s=construirInventario([c('4922',{venta:'1999.99',periodicidad:'Anual'})],[]).find(s=>s.id==='contrato:4922')!;assert.equal(s.ventaCentimos,199999);assert.equal(s.costeCentimos,183458);assert.ok(s.notas.some(n=>n.includes('2.000,00')));assert.equal(s.calendarioConfirmado,false)})
test('Fira no se oculta ni se asocia si su NIF contradice la clave coincidente',()=>{const all=construirInventario([c('2553'),c('4271',{nif:'B99999999'})],[]);assert.equal(all.find(s=>s.id==='contrato:2553')?.componentes?.[1].contrato,null);assert.ok(all.some(s=>s.id==='contrato:4271'))})
function espejoQuery(delta=0):RenovacionesQuery{return async(sql)=>{
 assert.match(sql,/^SELECT\b/);assert.match(sql,/\bLIMIT\b/)
 if(sql.includes('current_database()'))return[{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'on'}]
 if(sql.includes('information_schema.tables'))return sql.includes("table_name='facturas_recibidas'")?[]:['contratos_servicio','clientes_web','rentabilidad_lineas','facturas','facturas_emitidas'].map(table_name=>({table_name}))
 if(sql.includes('FROM contratos_servicio'))return['2553','4271'].map(contrato=>({contrato,cliente_clave:'borges',cliente:'Ajuntament de les Borges Blanques',nif:'P2507000D',producto:'GOOGLE',venta:'99.00',inicio:'2026-01-01',fin:null,concepto:'trimestral'}))
 if(sql.includes('FROM rentabilidad_lineas'))return['2553','4271'].map((contrato,i)=>({id:`native-${i}`,contrato,mes:'2027-01',importe:i?'145.80':'1360.80',factura_id:'77',numero:'ZOOM-TEST-2027',fecha:'2027-01-01',cliente_clave:'borges',nif:'P2507000D'}))
 if(sql.includes('FROM facturas_emitidas'))return[{id:'mirror',numero:'ZOOM-TEST-2027',fecha:'2027-01-01',nif:'P2507000D',estado:'EMITIDA',factura_isp_id:77,lineas:JSON.stringify(['2553','4271'].map((contractCode,i)=>({contractCode,periodStart:'2027-01-01',periodEnd:'2027-03-31',importeBase:i?145.8:1360.8+delta})))}]
 if(sql.includes('FROM facturas f'))return[{id:'77',numero:'ZOOM-TEST-2027',fecha:'2027-01-01',nif:'P2507000D',cliente_clave:'borges'}]
 throw Error(`SQL inesperado: ${sql}`)
}}
test('Un espejo ligado a la misma factura completa el periodo sin duplicar las líneas nativas',async()=>{const dto=await leerFuentesRenovaciones(espejoQuery(),'2026-12-24');assert.equal(dto.avisos.find(a=>a.servicioId==='contrato:2553'&&a.fecha==='2027-01-01')?.estado,'FACTURADO')})
test('Un espejo con importe diferente no reemplaza la evidencia nativa ni confirma factura',async()=>{const dto=await leerFuentesRenovaciones(espejoQuery(1),'2026-12-24');assert.equal(dto.avisos.find(a=>a.servicioId==='contrato:2553'&&a.fecha==='2027-01-01')?.estado,'REVISAR')})

test('Vall y Santber sin contrato localizado se muestran como planificación con importes sin dato',()=>{const all=construirInventario([],[]);for(const contrato of ['5829','5277']){const s=all.find(s=>s.id===`plan:mensual:${contrato}`)!;assert.ok(s);assert.equal(s.periodicidad,'MENSUAL');assert.equal(s.cambioDesde,'2027-01-01');assert.equal(s.ventaCentimos,null);assert.equal(s.importePrevistoCentimos,null);assert.equal(s.nif,null);assert.equal(s.clienteClave,null)}})
test('Planificaciones sin identidad no se declaran SIN_FACTURAR aunque falten evidencias',async()=>{const dto=await leerFuentesRenovaciones(espejoQuery(),'2027-02-02');for(const contrato of ['5829','5277']){const avisos=dto.avisos.filter(a=>a.servicioId===`plan:mensual:${contrato}`);assert.ok(avisos.length>0);assert.ok(avisos.every(a=>a.estado==='REVISAR'));assert.ok(avisos.every(a=>a.fecha>='2027-01-01'))}})

test('Un borrador con fechas e importes explícitos no certifica un periodo facturado',async()=>{const {evidenciaManualFactura}=await import('../lib/renovaciones/evidence');for(const estado of ['BORRADOR','ANULADA','CANCELADA','PROFORMA'])assert.deepEqual(evidenciaManualFactura({id:'borrador',numero:'P-1',fecha:'2027-01-01',nif:'P2507000D',estado,lineas:[{contractCode:'2553',periodStart:'2027-01-01',periodEnd:'2027-03-31',importeBase:1360.8}]}).evidencias,[])})
