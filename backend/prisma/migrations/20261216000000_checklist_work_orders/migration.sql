-- Fallas: orden creada desde una fila «No OK» del checklist diario.
-- Aditivo e idempotente: seguro reejecutar en cualquier instalación.
ALTER TABLE "WorkOrder" ADD COLUMN IF NOT EXISTS "checklist_row_id" UUID;
CREATE INDEX IF NOT EXISTS "WorkOrder_checklist_row_id_idx" ON "WorkOrder" ("checklist_row_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WorkOrder_checklist_row_id_fkey') THEN
    ALTER TABLE "WorkOrder"
      ADD CONSTRAINT "WorkOrder_checklist_row_id_fkey"
      FOREIGN KEY ("checklist_row_id") REFERENCES "DailyChecklistRow" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
