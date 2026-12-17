-- Informe diario y estadística de órdenes (v1.152.0). Aditivo e idempotente.

-- Hora de corte del informe diario (por defecto 7:00).
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "daily_report_cutoff_hour" INTEGER NOT NULL DEFAULT 7;

-- Notas del supervisor por día del informe.
CREATE TABLE IF NOT EXISTS "DailyReportNote" (
  "id" UUID NOT NULL,
  "date" DATE NOT NULL,
  "notes" TEXT NOT NULL,
  "updated_by_id" UUID,
  "updated_by_name" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DailyReportNote_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DailyReportNote_date_key" ON "DailyReportNote"("date");
