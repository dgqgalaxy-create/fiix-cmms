-- Paquete Planeación (v1.148.0): modo de programación del plan y avisos de planeación.
ALTER TABLE "MaintenancePlan" ADD COLUMN IF NOT EXISTS "schedule_mode" TEXT NOT NULL DEFAULT 'FIJO';

CREATE TABLE IF NOT EXISTS "PlanningNotice" (
    "key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlanningNotice_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "PlanningNotice_created_at_idx" ON "PlanningNotice"("created_at");
