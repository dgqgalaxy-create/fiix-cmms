-- Refacciones: compra ligada a la orden de trabajo y aviso de compra atrasada.
-- Aditivo e idempotente: seguro reejecutar en cualquier instalación.
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "work_order_id" UUID;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "late_notified_at" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "PurchaseOrder_work_order_id_idx" ON "PurchaseOrder" ("work_order_id");
CREATE INDEX IF NOT EXISTS "PurchaseOrder_status_expected_date_idx" ON "PurchaseOrder" ("status", "expected_date");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseOrder_work_order_id_fkey') THEN
    ALTER TABLE "PurchaseOrder"
      ADD CONSTRAINT "PurchaseOrder_work_order_id_fkey"
      FOREIGN KEY ("work_order_id") REFERENCES "WorkOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
