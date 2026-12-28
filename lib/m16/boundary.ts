import { m16Entorno } from './core'
export function m16QuestionPostAllowed(request: {method:string;nextUrl:{pathname:string;search:string;protocol:string;origin:string};headers:Headers},env:Readonly<Record<string,string|undefined>>):boolean {
  const entorno = m16Entorno(env)
  return entorno !== null && (entorno !== 'PRODUCTION' || request.nextUrl.origin === 'https://www.internetoperadores.com')
    && request.method==='POST' && request.nextUrl.pathname==='/api/admin/preguntale-al-panel' && !request.nextUrl.search && request.nextUrl.protocol==='https:'
    && request.headers.get('origin')===request.nextUrl.origin && request.headers.get('sec-fetch-site')==='same-origin'
    && request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json'
    && !request.headers.has('next-action') && !request.headers.has('x-io-acting-session')
}
