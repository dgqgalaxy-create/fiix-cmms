-- Órdenes y Activos: plantillas de orden, reapertura con motivo y garantía del activo.
-- Aditivo e idempotente: seguro reejecutar en cualquier instalación.
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "warranty_until" DATE;
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "warranty_notes" TEXT;
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "warranty_notified_at" TIMESTAMP(3);

ALTER TABLE "WorkOrder" ADD COLUMN IF NOT EXISTS "reopen_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "WorkOrder" ADD COLUMN IF NOT EXISTS "reopened_at" TIMESTAMP(3);
ALTER TABLE "WorkOrder" ADD COLUMN IF NOT EXISTS "reopen_reason" TEXT;

CREATE TABLE IF NOT EXISTS "WorkOrderTemplate" (
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "priority" "Priority" NOT NULL DEFAULT 'NORMAL',
  "maintenance_type" "MaintenanceType" NOT NULL DEFAULT 'CORRECTIVO',
  "category_id" UUID,
  "zone_id" UUID,
  "asset_id" UUID,
  "estimated_hours" DOUBLE PRECISION,
  "tasks" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "created_by_id" UUID,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkOrderTemplate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "WorkOrderTemplate_name_idx" ON "WorkOrderTemplate" ("name");
