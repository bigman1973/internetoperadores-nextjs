import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
const original=(Module as any)._load
let api:typeof import('../lib/area1/isp-advanced-client')
let projectBookInspection:typeof import('../lib/area1/isp-book-probe').projectBookInspection
let probeRequestGate:typeof import('../lib/area1/isp-advanced-probe').probeRequestGate
let runIspAdvancedProbe:typeof import('../lib/area1/isp-advanced-probe').runIspAdvancedProbe
try{(Module as any)._load=function(id:string,parent:unknown,isMain:boolean){return id==='server-only'?{}:original.call(this,id,parent,isMain)};api=require('../lib/area1/isp-advanced-client');({projectBookInspection}=require('../lib/area1/isp-book-probe'));({probeRequestGate,runIspAdvancedProbe}=require('../lib/area1/isp-advanced-probe'))}finally{(Module as any)._load=original}
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',FINANCE_STAGING_SANDBOX:'1',DATABASE_URL:'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas',ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'1',ISPGESTION_ADVANCED_USER:'fixture',ISPGESTION_ADVANCED_PASSWORD:'fixture',ISPGESTION_CF_ACCESS_CLIENT_ID:'fixture',ISPGESTION_CF_ACCESS_CLIENT_SECRET:'fixture',RENTABILIDAD_STAGING_CRON_SECRET:'fixture'}
const request=(extra='')=>new Request(`https://staging.fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=libro&operacion=facturas_avanzadas&pagina=0&periodo=2026-10${extra}`,{headers:{authorization:'Bearer fixture'}})
for(let m=1;m<=12;m++)test(`libro 2026 mes ${m}: sólo GET, mismo puente y página íntegra`,async()=>{
 const period=`2026-${String(m).padStart(2,'0')}`;let calls=0
 const client=api.createIspAdvancedClient({env,fetch:(async(input,init)=>{calls++;const u=new URL(String(input));assert.equal(u.origin,'https://isp.internetpanel.net');assert.equal(u.pathname,'/api/facturas_avanzadas/');assert.equal(u.searchParams.get('fecha_inicio'),`${period}-01`);assert.equal(u.searchParams.get('fecha_fin'),`${period}-${new Date(Date.UTC(2026,m,0)).getUTCDate()}`);assert.equal(u.searchParams.get('mostrar'),'100');assert.equal(u.searchParams.get('orden'),'ASC');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');assert.equal(init?.body,undefined);return Response.json([{factura:'CLL26/1',serie:'CLL',base_imponible:'10.00',iva_operacion:'2.10',total:'12.10',detalle:[{id_linea:1,importe:'10.00'}]}])}) as typeof fetch,maxRetries:0})
 const result=await client.readBookPage('facturas_avanzadas',{pagina:0,periodo:period});assert.equal(calls,1);assert.equal(result.records.length,1);assert.ok(Array.isArray(result.records[0].detalle));assert.equal(JSON.stringify(result).includes('CLL26/1'),false)
})
for(const patch of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{FINANCE_STAGING_SANDBOX:'0'},{DATABASE_URL:'postgresql://postgres:fixture@127.0.0.1:9/railway'},{ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'0'}])test(`libro deniega ${Object.keys(patch)[0]} antes de GET`,async()=>{
 let calls=0;const client=api.createIspAdvancedClient({env:{...env,...patch},fetch:(async()=>{calls++;throw Error('NO_NETWORK')}) as typeof fetch});await assert.rejects(client.readBookPage('facturas_avanzadas',{pagina:0,periodo:'2026-10'}));assert.equal(calls,0);assert.equal(probeRequestGate(request(),{...env,...patch})?.status,404)
})
for(const args of [{pagina:-1,periodo:'2026-10'},{pagina:201,periodo:'2026-10'},{pagina:1,periodo:'2025-10'},{pagina:1,periodo:'2026-13'},{pagina:1,periodo:'2026-01',url:'https://evil.invalid'},{pagina:1,periodo:'2026-01',campos_detalle:'*'}])test(`libro deniega entrada ${JSON.stringify(args)}`,async()=>{
 let calls=0;const client=api.createIspAdvancedClient({env,fetch:(async()=>{calls++;throw Error('NO_NETWORK')}) as typeof fetch});await assert.rejects(async()=>client.readBookPage('facturas_avanzadas',args as any));assert.equal(calls,0)
})
test('libro no trunca páginas mayores que 100',async()=>{const client=api.createIspAdvancedClient({env,fetch:(async()=>Response.json(Array.from({length:101},(_,id)=>({id})))) as typeof fetch});await assert.rejects(client.readBookPage('facturas_avanzadas',{pagina:0,periodo:'2026-10'}))})
test('inspector conserva forma/identidad de detalle pero no secretos ni textos privados',()=>{
 const input=[{factura:'CLL26/1',serie:'CLL',password:'DO_NOT_LEAK',nif:'DO_NOT_LEAK',banco:{iban:'DO_NOT_LEAK'},detalle:[{id_linea:8,contrato:4,base:'10.00',periodo:'2026-10',password:'DO_NOT_LEAK',email:'DO_NOT_LEAK',concepto:'DO_NOT_LEAK'}]}]
 const projected=projectBookInspection(input);const text=JSON.stringify(projected);assert.equal(text.includes('DO_NOT_LEAK'),false);assert.equal(text.includes('password'),false);assert.equal(projected.registros[0].factura,'CLL26/1');const d=projected.estructuras[0].fields.find(x=>x.campo==='detalle')!;assert.equal(d.tipo,'ARRAY');assert.equal(d.filas,1);assert.equal(d.muestra![0].id_linea,8);assert.equal(d.muestra![0].contrato,4);assert.ok(d.muestra![0].concepto_hash)
})
for(const query of ['&campos_detalle=*','&url=https://evil.invalid','&pagina=1','&periodo=2025-10'])test('guarda rechaza query adicional/duplicada '+query,()=>assert.equal(probeRequestGate(request(query),env)?.status,400))
test('marcador terminal acreditado se mantiene distinguido, no acredita libro completo',async()=>{const client=api.createIspAdvancedClient({env,fetch:(async()=>new Response('<b>no se han encontrado datos para el filtro solicitado</b>',{headers:{'Content-Type':'text/html'}})) as typeof fetch});const r=await client.readBookPage('facturas_avanzadas',{pagina:4,periodo:'2026-10'});assert.equal(r.envelope,'TERMINAL_MESSAGE');assert.equal(r.records.length,0)})
for(const body of ['<html>Authentication required</html>','<b>error</b>','<b>no se han encontrado datos</b><script>PRIVATE</script>'])test('HTML genérico nunca se convierte en ausencia '+body.slice(0,30),async()=>{const client=api.createIspAdvancedClient({env,fetch:(async()=>new Response(body,{headers:{'Content-Type':'text/html'}})) as typeof fetch});await assert.rejects(client.readBookPage('facturas_avanzadas',{pagina:4,periodo:'2026-10'}))})
test('PII en claves y contenedores privados no se publica',()=>{const r=projectBookInspection([{banco:{ES1234567890123456789012:'hidden'},detalle:[{ANA_PEREZ:'hidden',id_linea:1}],ANA_PEREZ:{ES1234567890123456789012:'hidden'}}]);const text=JSON.stringify(r);assert.equal(text.includes('ES1234567890123456789012'),false);assert.equal(text.includes('ANA_PEREZ'),false);assert.equal(r.estructuras[0].fields.some(f=>f.campo==='<campo-privado>'),false)})
test('metadatos acotados aunque el proveedor entregue muchos campos',()=>{const obj=Object.fromEntries(Array.from({length:600},(_,i)=>['campo_'+i,'x']));const r=projectBookInspection([{...obj,detalle:[obj]}]);assert.ok(r.campos.length<=100);assert.ok(r.estructuras[0].fields.length<=10);assert.ok(r.estructuras[0].fields.every(f=>f.claves.length<=50))})
test('preset de detalle fijo sólo en libro/facturas',async()=>{let query='';const client=api.createIspAdvancedClient({env,fetch:(async(input)=>{query=new URL(String(input)).searchParams.get('campos_detalle')||'';return Response.json([{factura:'CLL26/1',detalle:[{id_linea:1}]}])}) as typeof fetch});await client.readBookPage('facturas_avanzadas',{pagina:0,periodo:'2026-10',campos:'detalle-v1'});assert.ok(query.startsWith('id,id_factura,id_linea,contrato'));assert.equal(/password|token|iban|\*/.test(query),false);assert.equal(probeRequestGate(request('&campos=detalle-v1'),env),null)})
for(const campos of ['*','password','SELECT','detalle-v2'])test('preset desconocido rechazado '+campos,async()=>{let calls=0;const client=api.createIspAdvancedClient({env,fetch:(async()=>{calls++;throw Error('NO_NETWORK')}) as typeof fetch});await assert.rejects(async()=>client.readBookPage('facturas_avanzadas',{pagina:0,periodo:'2026-10',campos:campos as any}));assert.equal(calls,0);assert.equal(probeRequestGate(request('&campos='+campos),env)?.status,400)})
test('preset cerrado en modos previos',()=>{const r=new Request('https://staging.fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=contraste&operacion=facturas_avanzadas&periodo=2026-10&campos=detalle-v1',{headers:{authorization:'Bearer fixture'}});assert.equal(probeRequestGate(r,env)?.status,400)})
for(const preset of [false,true])test('inspector separa preset solicitado y catálogo observado '+preset,async()=>{
 let calls=0
 const forbidden=async()=>{throw Error('NO_REAL_TRANSPORT')}
 const result=await runIspAdvancedProbe(request(preset?'&campos=detalle-v1':''),forbidden,env,forbidden as typeof fetch,undefined,async(operation,page)=>{
  calls++;assert.equal(operation,'facturas_avanzadas');assert.equal(page.campos,preset?'detalle-v1':undefined);assert.equal(page.periodo,'2026-10');assert.equal(page.pagina,0)
  return {records:[{factura:'SYNTH26/1',serie:'SYNTH',detalle:[{id_linea:1,periodo:'2026-10'}]}],receivedRecords:1,envelope:'ARRAY'}
 })
 assert.equal(calls,1);assert.equal(result.status,200)
 const body=result.body as any
 assert.equal(body.camposSolicitados,preset?'detalle-v1':undefined);assert.equal(Object.hasOwn(body,'camposSolicitados'),preset);assert.ok(Array.isArray(body.campos));assert.ok(body.campos.includes('detalle'));assert.equal(body.periodo,'2026-10');assert.equal(body.cobertura,'PAGINA_NO_TOTAL');assert.equal(body.escriturasISP,0);assert.equal(body.importaciones,0);assert.equal(body.recalculos,0)
})

// material-v1: fixtures sintéticas; jamás runtime, variables locales ni red real.
import { ISP_MATERIAL_FIELDS, parseMaterialField, parseMaterialLine, projectMaterialBookInspection, reconcileMaterialLines } from '../lib/area1/isp-material-probe'
const materialFields='product_name,id_articulo,cantidad,precio_producto,total_linea,precio_costo,iva'
const materialLine=(extra:Record<string,unknown>={})=>({product_name:'Router sintético',id_articulo:'0007',cantidad:2,precio_producto:'100.00',total_linea:'121.00',precio_costo:'30.00',iva:'21',...extra})
for(let m=1;m<=12;m++)test(`material-v1 mes ${m}: mismo GET mensual sin IDs ni filtros inventados`,async()=>{
 let calls=0
 const periodo=`2026-${String(m).padStart(2,'0')}`
 const client=api.createIspAdvancedClient({env,maxRetries:0,fetch:(async(input,init)=>{
  calls++;const u=new URL(String(input))
  assert.equal(u.origin,'https://isp.internetpanel.net');assert.equal(u.pathname,'/api/facturas_avanzadas/')
  assert.deepEqual([...u.searchParams.keys()].sort(),['mostrar','pagina','orden','fecha_inicio','fecha_fin','campos_detalle'].sort())
  assert.equal(u.searchParams.get('campos_detalle'),materialFields);assert.equal(u.searchParams.get('campos_cabecera'),null)
  assert.equal(u.searchParams.get('mostrar'),'100');assert.equal(u.searchParams.get('pagina'),'0');assert.equal(u.searchParams.get('orden'),'ASC')
  assert.equal(u.searchParams.get('fecha_inicio'),`${periodo}-01`);assert.equal(u.searchParams.get('fecha_fin'),`${periodo}-${new Date(Date.UTC(2026,m,0)).getUTCDate()}`)
  assert.equal(init?.method,'GET');assert.equal(init?.body,undefined);assert.equal(init?.redirect,'error');assert.equal(init?.cache,'no-store');assert.equal(init?.credentials,'omit')
  return Response.json([{factura:'SYNTH26/1',fecha:`${periodo}-01`,base_imponible:'100.00',total:'121.00',detalle:[materialLine()]}])
 }) as typeof fetch})
 const result=await client.readBookPage('facturas_avanzadas',{pagina:0,periodo,campos:'material-v1'})
 assert.equal(calls,1);assert.equal(result.records.length,1);assert.equal(JSON.stringify(result).includes('Router'),false)
})
test('material mantiene exactamente la cabecera anterior y únicamente cambia campos_detalle',async()=>{
 const urls:URL[]=[];const client=api.createIspAdvancedClient({env,maxRetries:0,fetch:(async(input)=>{urls.push(new URL(String(input)));return Response.json([{factura:'SYNTH26/1'}])}) as typeof fetch})
 for(const campos of ['detalle-v1','material-v1'] as const)await client.readBookPage('facturas_avanzadas',{pagina:3,periodo:'2026-10',campos})
 assert.notEqual(urls[0].searchParams.get('campos_detalle'),urls[1].searchParams.get('campos_detalle'))
 urls.forEach(u=>u.searchParams.delete('campos_detalle'));assert.equal(String(urls[0]),String(urls[1]))
})
for(const operation of ['clientes','contratos_todos'] as const)test('material prohibido para '+operation,async()=>{
 let calls=0;const client=api.createIspAdvancedClient({env,fetch:(async()=>{calls++;throw Error('NO_NETWORK')}) as typeof fetch})
 await assert.rejects(async()=>client.readBookPage(operation,{pagina:0,campos:'material-v1'}));assert.equal(calls,0)
 const u=new URL(request('&campos=material-v1').url);u.searchParams.set('operacion',operation);u.searchParams.delete('periodo')
 assert.equal(probeRequestGate(new Request(u,{headers:{authorization:'Bearer fixture'}}),env)?.status,400)
})
for(const query of ['&campos_detalle=*','&campos_cabecera=factura','&filtrar=id','&valor_filtro=1','&simbolo_filtro==','&id=1','&id_factura=1','&campos=detalle-v1','&preset=material-v1'])test('material rechaza campo/filtro/caller '+query,()=>assert.equal(probeRequestGate(request('&campos=material-v1'+query),env)?.status,400))
for(const mode of ['lectura','contraste','puente','familias','inspeccionlibro'])test('material no abre otro modo '+mode,()=>{
 const u=new URL(request('&campos=material-v1').url);u.searchParams.set('modo',mode)
 assert.equal(probeRequestGate(new Request(u,{headers:{authorization:'Bearer fixture'}}),env)?.status,400)
})
for(const patch of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{FINANCE_STAGING_SANDBOX:'0'},{DATABASE_URL:'postgresql://postgres:fixture@127.0.0.1:9/railway'},{ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'0'},{ISPGESTION_ADVANCED_USER:''}])test('material guarda intacta '+Object.keys(patch)[0],async()=>{
 let calls=0;const noNetwork=(async()=>{calls++;throw Error('NO_NETWORK')}) as typeof fetch
 const client=api.createIspAdvancedClient({env:{...env,...patch},fetch:noNetwork})
 await assert.rejects(client.readBookPage('facturas_avanzadas',{pagina:0,periodo:'2026-10',campos:'material-v1'}));assert.equal(calls,0)
})
for(const [headers,status] of [[{authorization:''},401],[{authorization:'Bearer wrong'},401],[{cookie:'fixture'},403],[{'x-io-acting-session':'fixture'},403],[{'x-io-impersonation-context':'fixture'},403]] as const)test('material sin sesión ni Bearer alternativo '+Object.keys(headers)[0],async()=>{
 let calls=0;const denied=async()=>{calls++;throw Error('NO_PROVIDER')};const r=request('&campos=material-v1');const h=new Headers(r.headers);Object.entries(headers).forEach(([k,v])=>h.set(k,v))
 const result=await runIspAdvancedProbe(new Request(r.url,{headers:h}),denied,env,denied as typeof fetch,undefined,denied)
 assert.equal(result.status,status);assert.equal(calls,0)
})
for(const [row,state,value] of [
 [{},'ABSENT',undefined],[{precio_costo:null},'null',null],[{precio_costo:''},'EMPTY',''],[{precio_costo:'   '},'EMPTY',''],
 [{precio_costo:0},'DECLARED_ZERO',0],[{precio_costo:'0.00'},'DECLARED_ZERO','0.00'],[{precio_costo:'-0,000'},'DECLARED_ZERO','-0,000'],
 [{precio_costo:'12.45'},'value','12.45'],[{precio_costo:-3},'value',-3],
] as const)test('parser puro coste '+JSON.stringify(row),()=>{
 const before=JSON.stringify(row);const result=parseMaterialField(row,'precio_costo');assert.equal(result.state,state);assert.equal(result.value,value);assert.equal(JSON.stringify(row),before)
})
test('parser ignora herencia/getters y no ejecuta ni publica objetos/NaN/textos numéricos inválidos',()=>{
 let getters=0;const row=Object.defineProperty({},'precio_costo',{get(){getters++;return 'PRIVATE'}})
 assert.deepEqual(parseMaterialField(row,'precio_costo'),{state:'value',valid:false});assert.equal(getters,0)
 assert.equal(parseMaterialField(Object.create({precio_costo:0}),'precio_costo').state,'ABSENT')
 for(const value of [undefined,false,[],{iban:'PRIVATE'},NaN,Infinity,'PRIVATE','1e3','1.000,00','1.1234567']){
  const parsed=parseMaterialField({precio_costo:value},'precio_costo');assert.equal(parsed.state,'value');assert.equal(parsed.valid,false);assert.equal(Object.hasOwn(parsed,'value'),false)
 }
 for(const value of ['<script>PRIVATE</script>','x\nPRIVATE','x'.repeat(501)])assert.equal(parseMaterialField({product_name:value},'product_name').valid,false)
})
test('cuadre compara precio SIN IVA con base y total_linea CON IVA con total, no multiplica cantidad ni coste',()=>{
 const lines=[parseMaterialLine(materialLine()),parseMaterialLine(materialLine({cantidad:7,precio_producto:'50.00',total_linea:'60.50',precio_costo:'0'}),1)]
 const r=reconcileMaterialLines({base_imponible:'150.00',base_imponible_operacion:'150',total:'181.50',iva_operacion:'31.50'},lines)
 assert.equal(r.base.estado,'MATCH');assert.equal(r.base.sumaLineas,'150.00');assert.equal(r.total.estado,'MATCH');assert.equal(r.total.sumaLineas,'181.50');assert.equal(r.ivaImplicito.estado,'MATCH');assert.equal(r.ivaImplicito.sumaLineas,'31.50')
 assert.equal(r.multiplicadoPorCantidad,false);assert.equal(r.semanticaPrecioCosto,'NO_ACREDITADA_UNITARIO_O_LINEA');assert.equal(r.costeCeroNoAcreditaCosteReal,true)
 assert.equal(lines[1].campos.precio_costo.state,'DECLARED_ZERO');assert.equal(lines[0].campos.id_articulo.value,'0007')
 assert.equal(JSON.stringify(r).includes('costeTotal'),false)
})
test('conciliación conserva descuentos, signos y diferencias; total_linea nunca es base',()=>{
 const line=parseMaterialLine(materialLine({cantidad:-2,precio_producto:'-100.00',total_linea:'-121.00',precio_costo:'-5'}))
 const r=reconcileMaterialLines({base_imponible:'-90.00',total:'-108.90',total_descuento:'10',total_retencion:'0'},[line])
 assert.equal(r.base.estado,'MISMATCH');assert.equal(r.base.sumaLineas,'-100.00');assert.equal(r.base.diferencia,'-10.00')
 assert.equal(r.total.diferencia,'-12.10');assert.equal(r.descuentosYRetenciones,'NO_INFERIDOS_NI_APLICADOS')
 const unitHypothesis=reconcileMaterialLines({base_imponible:'200.00',total:'242.00'},[parseMaterialLine(materialLine())])
 assert.equal(unitHypothesis.base.estado,'MISMATCH');assert.equal(unitHypothesis.base.sumaLineas,'100.00')
})
test('cuadre no redondea a un falso MATCH: fracciones de céntimo y decimales exactos',()=>{
 const lines=[parseMaterialLine(materialLine({precio_producto:'0.10',total_linea:'0.121'})),parseMaterialLine(materialLine({precio_producto:'0.20',total_linea:'0.242'}))]
 const r=reconcileMaterialLines({base_imponible:'0,30',total:'0.363',iva_operacion:'0.063'},lines)
 assert.equal(r.base.estado,'MATCH');assert.equal(r.total.estado,'MATCH');assert.equal(r.total.sumaLineas,'0.363');assert.equal(r.ivaImplicito.sumaLineas,'0.063')
 const mismatch=reconcileMaterialLines({base_imponible:'0.30',total:'0.36'},lines);assert.equal(mismatch.total.estado,'MISMATCH');assert.equal(mismatch.total.diferencia,'0.003')
})
test('ausencia/null/EMPTY/inválidos no producen sumas ni costes cero ficticios; cabeceras contradictorias fallan cerradas',()=>{
 for(const value of [undefined,null,'',{},'INVALID']){
  const r=reconcileMaterialLines({base_imponible:100,total:121},[parseMaterialLine(materialLine({precio_producto:value,total_linea:value}))])
  assert.equal(r.base.estado,'INCOMPLETE_LINES');assert.equal(r.base.sumaLineas,null);assert.equal(r.total.sumaLineas,null)
 }
 const empty=reconcileMaterialLines({base_imponible:0,total:0},[]);assert.equal(empty.base.estado,'INCOMPLETE_LINES')
 const valid=[parseMaterialLine(materialLine())]
 assert.equal(reconcileMaterialLines({base_imponible:100,base_imponible_operacion:99,total:121},valid).base.estado,'HEADER_CONFLICT')
 assert.equal(reconcileMaterialLines({base_imponible:null,total:121},valid).base.estado,'HEADER_INVALID')
 assert.equal(reconcileMaterialLines({},valid).base.estado,'HEADER_ABSENT')
})
test('proyección material devuelve todas las líneas públicas sin contactos/bancos ni hashes de cliente',()=>{
 const secret='PRIVATE_MUST_NOT_LEAK'
 const lines=Array.from({length:8},(_,i)=>materialLine({product_name:`Producto ${i}`,precio_costo:i===0?'0':'10',email:secret,iban:secret,cliente:{nombre:secret},salario:secret,concepto:secret}))
 const input=[{factura:'SYNTH26/1',fecha:'2026-10-01',base_imponible:'800.00',total:'968.00',detalle:lines,nombre_cliente:secret,nif:secret,banco:{iban:secret},email:secret,coste_personal:secret,observaciones:secret,ANA_PEREZ:secret}]
 const before=JSON.stringify(input),r=projectMaterialBookInspection(input),text=JSON.stringify(r)
 assert.equal(JSON.stringify(input),before);assert.equal(text.includes(secret),false);assert.equal(/email|iban|nombre_cliente|coste_personal|salario|ANA_PEREZ/.test(text),false)
 assert.equal(r.material[0].lineas.length,8);assert.equal(r.material[0].lineasRecibidas,8);assert.equal(r.material[0].lineasDevueltas,8);assert.equal(r.material[0].truncado,false)
 assert.equal(r.material[0].lineas[7].campos.product_name.value,'Producto 7');assert.equal(r.material[0].lineas[7].campos.precio_costo.value,'10')
 assert.deepEqual(Object.keys(r.material[0].lineas[0].campos),[...ISP_MATERIAL_FIELDS]);assert.equal(r.material[0].conciliacion.base.estado,'MATCH')
 assert.deepEqual(Object.keys(r.registros[0]).sort(),['factura','fecha','base_imponible','total'].sort())
})
for(const container of ['detalle','detalles','detalles_pedido','lineas','items','articulos','productos','servicios'])test('material contenedor cerrado '+container,()=>{
 const r=projectMaterialBookInspection([{factura:'SYNTH26/1',[container]:[materialLine()]}]);assert.equal(r.material[0].estadoDetalle,'value');assert.equal(r.material[0].lineasDevueltas,1)
})
test('material distingue contenedor ausente/null/vacío/ambiguo/desconocido sin declarar completitud',()=>{
 const cases=[{},{detalle:null},{detalle:[]},{detalle:{}},{detalle:[materialLine()],lineas:[materialLine()]},{contenedor_desconocido:[materialLine()]}]
 const states=['ABSENT','null','EMPTY','UNSUPPORTED_SHAPE','AMBIGUOUS','ABSENT']
 cases.forEach((row,i)=>{const r=projectMaterialBookInspection([row]);assert.equal(r.material[0].estadoDetalle,states[i]);assert.equal(r.material[0].lineas.length,0);assert.equal(r.material[0].conciliacion.base.estado,'INCOMPLETE_LINES')})
 const invalid=projectMaterialBookInspection([{detalle:[null,'PRIVATE',materialLine()]}]);assert.equal(invalid.material[0].lineasDevueltas,3);assert.equal(invalid.material[0].lineas[0].validRow,false);assert.equal(invalid.material[0].conciliacion.base.estado,'INCOMPLETE_LINES');assert.equal(JSON.stringify(invalid).includes('PRIVATE'),false)
})
test('límites duros no truncan silenciosamente ni convierten huecos en cero',()=>{
 assert.throws(()=>projectMaterialBookInspection(Array.from({length:101},()=>({}))),/MATERIAL_PAGE_TOO_LARGE/)
 assert.throws(()=>projectMaterialBookInspection([{detalle:Array.from({length:10001},()=>materialLine())}]),/MATERIAL_DETAILS_TOO_LARGE/)
 const r=projectMaterialBookInspection(Array.from({length:100},(_,i)=>({factura:`SYNTH26/${i}`,detalle:[materialLine()]})));assert.equal(r.material.length,100)
})
test('probe material transmite preset literal, identidad y líneas completas, nunca autoraw; cero escritores y red adicional',async()=>{
 let calls=0,otherCalls=0;const forbidden=async()=>{otherCalls++;throw Error('NO_NETWORK_OR_DB')}
 const result=await runIspAdvancedProbe(request('&campos=material-v1'),forbidden,env,forbidden as typeof fetch,undefined,async(operation,page)=>{
  calls++;assert.equal(operation,'facturas_avanzadas');assert.deepEqual(page,{pagina:0,periodo:'2026-10',campos:'material-v1'})
  return {records:[{factura:'SYNTH26/1',fecha:'2026-10-01',base_imponible:'600.00',total:'726.00',nombrecompleto:'PRIVATE',banco:{iban:'PRIVATE'},detalle:Array.from({length:6},()=>materialLine({email:'PRIVATE'}))}],receivedRecords:1,envelope:'ARRAY'}
 })
 assert.equal(calls,1);assert.equal(otherCalls,0);assert.equal(result.status,200);const body=result.body as any
 assert.equal(body.camposSolicitados,'material-v1');assert.ok(Array.isArray(body.campos));assert.equal(body.pagina,0);assert.equal(body.mostrar,100);assert.equal(body.cobertura,'PAGINA_NO_TOTAL')
 assert.equal(body.material[0].lineas.length,6);assert.equal(body.material[0].conciliacion.base.estado,'MATCH');assert.equal(body.registros[0].factura,'SYNTH26/1');assert.match(body.huellaPagina,/^[a-f0-9]{64}$/)
 assert.equal(JSON.stringify(body).includes('PRIVATE'),false);assert.equal(body.escriturasISP,0);assert.equal(body.importaciones,0);assert.equal(body.recalculos,0)
})
test('probe material no oculta truncamientos de página ni inventa un lector',async()=>{
 const forbidden=async()=>{throw Error('NO_NETWORK_OR_DB')}
 assert.equal((await runIspAdvancedProbe(request('&campos=material-v1'),forbidden,env,forbidden as typeof fetch)).status,503)
 await assert.rejects(runIspAdvancedProbe(request('&campos=material-v1'),forbidden,env,forbidden as typeof fetch,undefined,async()=>({records:[{factura:'SYNTH26/1'}],receivedRecords:2})),/BOOK_TRUNCATED/)
})

for(const field of ISP_MATERIAL_FIELDS)test('cinco estados explícitos para campo literal '+field,()=>{
 assert.equal(parseMaterialField({},field).state,'ABSENT');assert.equal(parseMaterialField({[field]:null},field).state,'null');assert.equal(parseMaterialField({[field]:''},field).state,'EMPTY')
 assert.equal(parseMaterialField({[field]:'0.00'},field).state,'DECLARED_ZERO');assert.equal(parseMaterialField({[field]:'1.25'},field).state,'value')
})
test('material sin detalle o con página terminal nunca inventa cero líneas ni coste real cero',async()=>{
 let calls=0;const forbidden=async()=>{throw Error('NO_NETWORK_OR_DB')}
 const result=await runIspAdvancedProbe(request('&campos=material-v1'),forbidden,env,forbidden as typeof fetch,undefined,async()=>{calls++;return {records:[],receivedRecords:0,envelope:'TERMINAL_MESSAGE'}})
 assert.equal(calls,1);assert.equal(result.status,200);const body=result.body as any
 assert.deepEqual(body.material,[]);assert.deepEqual(body.registros,[]);assert.equal(body.formato,'TERMINAL_MESSAGE');assert.equal(body.cobertura,'PAGINA_NO_TOTAL')
})
test('decimal numérico JSON y decimal textual no se normalizan perdiendo valores originales',()=>{
 const line=parseMaterialLine(materialLine({cantidad:1.5,precio_producto:0.1,total_linea:'0,1210',precio_costo:'0007',iva:21}))
 assert.equal(line.campos.cantidad.value,1.5);assert.equal(line.campos.precio_producto.value,0.1);assert.equal(line.campos.total_linea.value,'0,1210')
 assert.equal(line.campos.precio_costo.valid,false);assert.equal(Object.hasOwn(line.campos.precio_costo,'value'),false)
})
