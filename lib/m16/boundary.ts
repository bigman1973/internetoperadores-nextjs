export function m16QuestionPostAllowed(request: {method:string;nextUrl:{pathname:string;search:string;protocol:string;origin:string};headers:Headers},env:Readonly<Record<string,string|undefined>>):boolean {
  return env.VERCEL_ENV==='preview' && env.VERCEL_GIT_COMMIT_REF==='staging' && env.FINANCE_STAGING_SANDBOX==='1' && env.FINANCE_DEPLOYMENT_READ_ONLY!=='1'
    && request.method==='POST' && request.nextUrl.pathname==='/api/admin/preguntale-al-panel' && !request.nextUrl.search && request.nextUrl.protocol==='https:'
    && request.headers.get('origin')===request.nextUrl.origin && request.headers.get('sec-fetch-site')==='same-origin'
    && request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json'
    && !request.headers.has('next-action') && !request.headers.has('x-io-acting-session')
}
