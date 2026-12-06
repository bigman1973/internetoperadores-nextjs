import { Prisma } from '@prisma/client';
import { withPrivateRentabilidadRead, assertPrivateSelect } from './private-read';
import { getImputacionesConfigFromTransaction } from './imputaciones-store';
import { readDraxtonCommissionSource, publicDraxtonCommissionDto } from './draxton-comision-reader';
import { monthSchema } from './types';

export async function readPrivateImputacionesConfig(month:string,actorId:number) {
  monthSchema.parse(month);
  return withPrivateRentabilidadRead(actorId,async (tx,mode) => ({
    ...await getImputacionesConfigFromTransaction(tx,month,mode==='production-read-only'),
    readOnly:mode==='production-read-only',
  }));
}
/** Documented declaration is display metadata, never fiscal proof. Not a staging impersonation. */
const approvedDeclaration={companyProvider:'EmpresaConsultora' as const,declaredIdentity:'JosepVerdura' as const,declaredAt:'2026-12-02' as const,actor:'Víctor' as const,relation:'DECLARED_BY_VICTOR' as const};
export async function readPrivateDraxtonCommission(month:string,actorId:number) {
  monthSchema.parse(month);
  return withPrivateRentabilidadRead(actorId,async (tx,mode) => {
    const query=async (sql:string,args:unknown[]=[]) => {
      assertPrivateSelect(sql);
      // Convert the source's indexed placeholders to Prisma bindings, never interpolate values.
      const strings:string[]=[],values:unknown[]=[];let start=0;
      for (const match of sql.matchAll(/\$(\d+)/g)) {
        strings.push(sql.slice(start,match.index));const index=Number(match[1])-1;
        if (index<0 || index>=args.length) throw new Error('RENTABILIDAD_INVALID_BIND');
        values.push(args[index]);start=match.index!+match[0].length;
      }
      strings.push(sql.slice(start));
      return tx.$queryRaw<any[]>(Prisma.sql(strings as unknown as TemplateStringsArray,...values));
    };
    const result=publicDraxtonCommissionDto(await readDraxtonCommissionSource(query,month,{stage:mode==='staging'?'staging':undefined,declarationDeclared:mode==='staging',publicOnly:true}));
    // Approved code declaration, explicitly independent of identity/documentary coverage.
    return {...result,declaration:approvedDeclaration,readOnly:mode==='production-read-only'};
  });
}
