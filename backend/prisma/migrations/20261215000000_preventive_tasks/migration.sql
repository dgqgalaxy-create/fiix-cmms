-- Preventivos: pasos por plan, responsables y cuadrilla; pasos palomeables por OT.
-- Aditivo e idempotente: seguro reejecutar en cualquier instalación.
ALTER TABLE "MaintenancePlan" ADD COLUMN IF NOT EXISTS "tasks" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "MaintenancePlan" ADD COLUMN IF NOT EXISTS "assigned_user_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
ALTER TABLE "MaintenancePlan" ADD COLUMN IF NOT EXISTS "crew_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaintenancePlan_crew_id_fkey') THEN
    ALTER TABLE "MaintenancePlan"
      ADD CONSTRAINT "MaintenancePlan_crew_id_fkey"
      FOREIGN KEY ("crew_id") REFERENCES "Crew" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "WorkOrderTask" (
  "id" UUID NOT NULL,
  "work_order_id" UUID NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0,
  "text" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDIENTE',
  "done_at" TIMESTAMP(3),
  "done_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkOrderTask_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "WorkOrderTask_work_order_id_idx" ON "WorkOrderTask" ("work_order_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WorkOrderTask_work_order_id_fkey') THEN
    ALTER TABLE "WorkOrderTask"
      ADD CONSTRAINT "WorkOrderTask_work_order_id_fkey"
      FOREIGN KEY ("work_order_id") REFERENCES "WorkOrder" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WorkOrderTask_done_by_id_fkey') THEN
    ALTER TABLE "WorkOrderTask"
      ADD CONSTRAINT "WorkOrderTask_done_by_id_fkey"
      FOREIGN KEY ("done_by_id") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
