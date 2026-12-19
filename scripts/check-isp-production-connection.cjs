'use strict';
/** Run only in an authorized isolated server process holding the effective
 * Production secrets. Does not read files, database, sessions, or import data.
 * It is NOT a deployment, an env loader, or proof that existing deployments
 * already contain newly-created Vercel secrets. */
const KEYS=['ISPGESTION_ADVANCED_USER','ISPGESTION_ADVANCED_PASSWORD','ISPGESTION_CF_ACCESS_CLIENT_ID','ISPGESTION_CF_ACCESS_CLIENT_SECRET'];
const URL_EXACT='https://isp.internetpanel.net/api/clientes?mostrar=1&pagina=1&orden=id';
async function checkProductionIspConnection(env=process.env,http=globalThis.fetch){
 const result={operation:'clientes',method:'GET',requests:0,retries:0,imports:0,writes:0,ok:false};
 if(env.VERCEL_ENV!=='production'||env.FINANCE_STAGING_SANDBOX==='1')return {...result,code:'PRODUCTION_SERVER_REQUIRED'};
 if(KEYS.some(k=>typeof env[k]!=='string'||!env[k].trim()||/[\r\n\0]/.test(env[k])))return {...result,code:'PRODUCTION_SECRETS_UNAVAILABLE'};
 if(env.ISPGESTION_ADVANCED_BASE_URL&&env.ISPGESTION_ADVANCED_BASE_URL!=='https://isp.internetpanel.net/api')return {...result,code:'ISP_BASE_INVALID'};
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);let response;
 try{
  result.requests=1;
  response=await http(URL_EXACT,{method:'GET',redirect:'error',cache:'no-store',credentials:'omit',signal:controller.signal,headers:{Authorization:'Basic '+Buffer.from(env.ISPGESTION_ADVANCED_USER+':'+env.ISPGESTION_ADVANCED_PASSWORD,'utf8').toString('base64'),'CF-Access-Client-Id':env.ISPGESTION_CF_ACCESS_CLIENT_ID,'CF-Access-Client-Secret':env.ISPGESTION_CF_ACCESS_CLIENT_SECRET,Accept:'application/json','Cache-Control':'no-store'}});
  result.httpStatus=response.status;
  if(response.status!==200)return {...result,code:response.status===401||response.status===403?'ISP_ACCESS_DENIED':'ISP_HTTP_ERROR'};
  if(!/^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(response.headers.get('content-type')||''))return {...result,code:'ISP_JSON_REQUIRED'};
  const reader=response.body?.getReader();if(!reader)return {...result,code:'ISP_BODY_REQUIRED'};
  const buffers=[];let bytes=0;
  while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>100000){await reader.cancel();return {...result,code:'ISP_RESPONSE_TOO_LARGE'};}buffers.push(Buffer.from(part.value));}
  let body;try{body=JSON.parse(Buffer.concat(buffers).toString('utf8'));}catch{return {...result,code:'ISP_JSON_INVALID'};}
  if(body&&typeof body==='object'&&!Array.isArray(body)&&(body.error||body.errores||body.success===false||body.ok===false))return {...result,code:'ISP_REMOTE_ERROR'};
  const records=Array.isArray(body)?body:body&&typeof body==='object'?[body.data,body.datos,body.clientes,body.resultados].find(Array.isArray):undefined;
  if(!records||records.length>1)return {...result,code:'ISP_BOUNDED_RECORDS_REQUIRED'};
  return {...result,ok:true,recordsReceived:records.length,code:'ISP_PRODUCTION_CREDENTIALS_ACCEPTED'};
 }catch{return {...result,code:controller.signal.aborted?'ISP_TIMEOUT':'ISP_TRANSPORT_FAILED'};}
 finally{clearTimeout(timer);if(response?.body&&!response.body.locked)await response.body.cancel().catch(()=>{});}
}
module.exports={checkProductionIspConnection};
if(require.main===module){
 if(process.argv.includes('--if-production')&&process.env.VERCEL_ENV!=='production')console.log(JSON.stringify({ok:true,skipped:true,reason:'NOT_PRODUCTION_BUILD',requests:0}));
 else checkProductionIspConnection().then(result=>{console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;});
}
