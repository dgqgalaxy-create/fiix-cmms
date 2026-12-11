/**
 * Prueba de integración AISLADA de los campos propios configurables (ocultar, renombrar, obligatorio).
 * Base temporal `manvik_test_*`; NUNCA toca la base operativa.
 * Ejecutar desde backend/: bash scripts/run-field-config-test.sh
 */
import assert from 'node:assert/strict';
import prisma from '../src/config/prisma';
import {
  BUILT_IN_FIELDS,
  clearFieldConfigCache,
  getFieldConfig,
  missingRequiredField,
  sanitizeFieldConfig,
} from '../src/utils/fieldConfig';

async function main() {
  const dbName = process.env.DATABASE_URL ?? '';
  if (!dbName.includes('manvik_test')) {
    throw new Error(`Negado: DATABASE_URL no apunta a una base de prueba (${dbName})`);
  }

  // 1) Limpieza: claves desconocidas fuera, solo lo permitido por campo, etiquetas recortadas.
  const clean = sanitizeFieldConfig({
    WORK_ORDER: {
      title: { hidden: true }, // indispensable: no está en el catálogo
      description: { required: true, label: '  Detalle   del trabajo ' },
      priority: { hidden: true, required: true }, // no se puede hacer obligatorio
      requester: { required: true }, // igual que el de fábrica: no se guarda
      due_date: { hidden: true, required: true }, // oculto manda
      hack: { hidden: true },
    },
    ITEM: { minimum_inventory: { hidden: true }, uom: { label: 'Unidad de medida' } },
    BOGUS: { x: { hidden: true } },
  });
  assert.deepEqual(clean.WORK_ORDER, {
    description: { required: true, label: 'Detalle del trabajo' },
    priority: { hidden: true },
    due_date: { hidden: true },
  });
  assert.deepEqual(clean.ITEM, { uom: { label: 'Unidad de medida' } }, 'stock mínimo no se puede ocultar');
  assert.deepEqual(clean.ASSET, {});
  assert.equal(sanitizeFieldConfig({ ASSET: { brand: { required: false } } }).ASSET.brand?.required, false, 'quitar obligatorio de fábrica sí se guarda');
  console.log('  ✓ Limpieza de la configuración');

  // 2) Sin configuración: no se exige nada en el servidor (altas automáticas siguen igual).
  assert.equal(await missingRequiredField('WORK_ORDER', {}), null);
  assert.equal(await missingRequiredField('ASSET', {}), null, 'marca/modelo de fábrica solo se piden en el formulario');

  // 3) Con configuración guardada: el servidor exige los obligatorios con el nombre de la empresa.
  await prisma.systemSettings.create({
    data: {
      field_config: sanitizeFieldConfig({
        WORK_ORDER: { description: { required: true, label: 'Detalle' }, request_image: { required: true } },
        ITEM: { vendor: { required: true } },
      }),
    },
  });
  clearFieldConfigCache();
  const cfg = await getFieldConfig(true);
  assert.equal(cfg.WORK_ORDER.description?.label, 'Detalle');
  assert.equal(await missingRequiredField('WORK_ORDER', { description: '  ' }), 'El campo «Detalle» es obligatorio.');
  assert.equal(
    await missingRequiredField('WORK_ORDER', { description: 'Fuga' }, {}),
    'El campo «Foto de la falla» es obligatorio.'
  );
  assert.equal(await missingRequiredField('WORK_ORDER', { description: 'Fuga' }, { request_image: [{}] }), null);
  assert.equal(await missingRequiredField('ITEM', { vendor_id: '' }), 'El campo «Proveedor» es obligatorio.');
  assert.equal(await missingRequiredField('ITEM', { vendor_id: 'v1' }), null);
  console.log('  ✓ El servidor exige los campos obligatorios configurados');

  // 4) Catálogo: todo campo obligatorio-validable apunta a un campo del cuerpo o a un archivo.
  for (const defs of Object.values(BUILT_IN_FIELDS)) {
    for (const def of defs) {
      if (def.requirable) assert.ok(def.body || def.file, `campo ${def.key} sin body/file`);
    }
  }
  console.log('  ✓ Catálogo de campos consistente');

  console.log('\nTodas las comprobaciones de campos configurables pasaron ✔');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
