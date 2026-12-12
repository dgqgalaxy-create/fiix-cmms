-- Importación programada de Google Sheets (frecuencia, opciones y último resultado).
-- Aditivo e idempotente: seguro reejecutar en cualquier instalación.
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "sheets_import_schedule" JSONB;
