import type { Area4Section } from '@/lib/area4/section-registry'
/** Sólo metadatos. Área sistemas: propietario real, sin actuación. No baseline ni grants. */
export const M16_SECTIONS: readonly Area4Section[] = [{
  key:'m16-preguntale-panel',areaCode:'admin.sistemas.preguntale_panel',group:'Operación',label:'Pregúntale al panel',
  surfaces:[
    {path:'/admin/preguntale-al-panel',kind:'page',actions:['V'],availability:{stagingOnly:false}},
    {path:'/api/admin/preguntale-al-panel',kind:'api',actions:['V'],availability:{stagingOnly:false},request:{commandBodyLimit:4096,requiredActions:{POST:['V']}}},
    {path:'/api/admin/preguntale-al-panel/auditoria',kind:'api',actions:['V'],availability:{stagingOnly:false},request:{requiredActions:{GET:['V'],HEAD:['V']}}},
  ],
}]
