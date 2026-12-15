-- Mejoras M-1 a M-11 (v1.149.0). Aditivo e idempotente.

-- M-5: botón de Compras hacia el sistema externo, configurable en Configuración → Empresa.
-- La primera vez (al crear las columnas) se conserva el enlace que la instalación original tenía
-- escrito en el código, para que su botón no desaparezca al actualizar. En una base nueva las
-- columnas ya las crea «db push» y este bloque no hace nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'SystemSettings')
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'SystemSettings' AND column_name = 'purchase_link_url'
     ) THEN
    ALTER TABLE "SystemSettings" ADD COLUMN "purchase_link_url" TEXT;
    ALTER TABLE "SystemSettings" ADD COLUMN "purchase_link_label" TEXT;
    UPDATE "SystemSettings" SET "purchase_link_url" = 'http://lpet.tscloud.mx', "purchase_link_label" = 'Acceder a SAP';
  END IF;
END $$;
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "purchase_link_url" TEXT;
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "purchase_link_label" TEXT;

-- M-11: verificación en dos pasos (opcional por usuario). Las claves van en tabla aparte.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "totp_enabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS "UserTwoFactor" (
  "user_id" UUID NOT NULL,
  "secret" TEXT,
  "pending_secret" TEXT,
  "last_step" INTEGER,
  "recovery_codes" JSONB,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UserTwoFactor_pkey" PRIMARY KEY ("user_id")
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserTwoFactor_user_id_fkey') THEN
    ALTER TABLE "UserTwoFactor" ADD CONSTRAINT "UserTwoFactor_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
