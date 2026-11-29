# Área 1 — excepción puntual de migración de empresa

Fecha: **29/11/2026**. Autorización escrita de **Víctor («Sí»)**, transmitida por Claude en esta tarea.

La migración `20261206_crm_actividades_empresa` se renombra a `20261206_area1_crm_actividades_empresa`. El SQL UP/DOWN no cambia. SHA256 UP: `421351e0d933661356f8be1ad68ee985268f5a26e540f4a4bbfdc9634582897e`; DOWN: `22f9061917d116f9787a3f81439a2162a5d446bb48413a10f28a7fcace6b6e49`.

La excepción del check exige nombre **y hash integral exactos**, además de exactamente una aparición de cada sentencia:

```sql
ALTER TABLE "crm_actividades" ALTER COLUMN "contacto_id" DROP NOT NULL;
ALTER TABLE "crm_tareas" ALTER COLUMN "contacto_id" DROP NOT NULL;
```

Son relajaciones de obligatoriedad de la persona, no borrados. Empresa opcional con FK RESTRICT, CHECK destino y nuevos índices permiten nota/llamada/tarea/reunión local de empresa sin persona ficticia. No se cambia ni borra ninguna actividad o tarea histórica. Tras retirar únicamente esas dos sentencias del texto validado, se aplica **el detector destructivo conservador original**. Cualquier cambio de bytes, otro nombre, otro DROP, sentencia añadida o duplicación falla cerrado. Baseline legacy intacto.

Staging ya tenía el SQL aplicado: se reconciliará exclusivamente `migration_name` de su fila existente en `_prisma_migrations`, dentro de transacción con bloqueo y verificación de checksum/estado. No se reaplica SQL ni se altera checksum, id, timestamps, pasos o datos de negocio. La evidencia operativa se conserva fuera del repositorio; este registro no afirma ejecución antes de producirse.

TANDA 3 excluye Comprobar sin movimientos y su migración, Documentos y Selected/10. Panel IO. No se conceden permisos ni se abren importaciones, Outlook o correo. Se requiere build limpio, batería de áreas y ensayo local UP/DOWN antes de publicar por PR normal protegido.
