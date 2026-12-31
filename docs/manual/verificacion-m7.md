# Verificación de la entrega M7

24/12/2026 · Borrador v0.9 · Internet Operadores.

## Documentación

| Comprobación | Resultado |
|---|---|
| Fuente Markdown | Diez capítulos, índice, versión/fecha y referencias visibles. |
| PDF corporativo | 94 páginas A4; compilación sin avisos; verificador determinista 10/10 PASS. Título y autor correctos, texto, fuentes e imágenes presentes. |
| Word editable | Índice actualizado con LibreOffice; PDF de QA de 133 páginas. Campos PAGE/NUMPAGES y cabecera corporativa. La paginación depende del editor. |
| Resumen para dirección | Exactamente páginas 3–4 en PDF corporativo y PDF de QA del Word. |
| Navegación | Los siete grupos se describen con fines, perfiles orientativos, pasos y controles. Capturas reales de navegación sin personas ni cifras. |
| Rutas | Las 625 entradas del inventario se encuentran en PDF y Word. Comprobación de extracción en orden de lectura, sin falsos negativos por entremezcla de columnas. |
| Variables | 275 nombres únicos y vacíos en `.env.example`; los 275 están en PDF y Word. No se detectan asignaciones de valores en el Markdown. |
| Datos y SQL | Inventarios de 235 modelos Prisma, 57 tablas solo SQL, 78 enums y 131 archivos SQL; distinción entre migración, SQL manual y guardas. No se instalan objetos reales. |
| Crons | Siete entradas de `vercel.json`, invocadores y workflows. No se activan ni modifican tareas. |
| Revisión visual | Portada, índice, dirección, tablas de uso, rutas, SQL, variables y referencias; muestras distribuidas. Sin recortes observados en las muestras. Tablas con cabecera repetida y rutas con oportunidades de salto. |
| Sanitización | Revisión de texto y capturas; sin contraseñas, tokens, claves, DSN autenticado, sueldos reales ni márgenes de clientes. Los identificadores técnicos de plataforma no son credenciales. |

La comprobación automática inicial del PDF se ajustó al título completo real y a patrones de marcador explícito: la palabra española «todo» y los nombres técnicos que la contienen no son placeholders. La verificación final pasa los diez controles.

## Código de la base revisada

| Comprobación local | Resultado y límite |
|---|---|
| Instalación congelada | PASS. |
| Inventario A4 | 11/11 PASS. |
| Infraestructura básica | 7/7 PASS. |
| Batería conjunta de infraestructura | 8/9 PASS; fallos suplementarios consignados en el manual. |
| Lint | FAIL heredado: script de `next lint` no compatible con la versión real. |
| TypeScript independiente | FAIL heredado. El build ignora errores de tipos; no equivale a typecheck. |
| `pnpm build` previo al push | PASS, exit 0, repetido el 24/12/2026 con PostgreSQL 16 local desechable. Entorno de credenciales externas excluido; marcador IA no funcional para construcción de rutas. |

Estas pruebas son **LOCAL_ONLY_NOT_RELEASE_EVIDENCE**: no certifican integraciones, QA global ni publicación. No se ha conectado a Railway ni se han llamado Microsoft, ISP, bancos o proveedores de comunicaciones para probar operaciones de negocio.

## Alcance del cambio

Solo `docs/manual/`. Rama `docs/manual-corporativo-m7-20261224`, nacida de staging `20ec8c09d97877f6327f75a09c16adddf1ebc28e`. PR hacia staging sin merge. Sin cambios de aplicación, variables, Azure, usuarios, DNS o producción. El estado externo del manual es una fotografía del corte, no una monitorización posterior.

`historial-m7.md` registra los desarrollos documentales. La inserción efectiva en `desarrollo_historial` queda pendiente de un operador autorizado en el destino aislado tras integración; el workflow no escucha esta rama.

Claude y Dirección deben revisar contenido y puntos **por confirmar** antes de aprobar. Los cambios futuros de M1–M6, permisos, entornos, esquemas y rutinas requieren una nueva versión y nuevas evidencias.
