-- Ports and other organisations that read certificates and CO2 figures through the API, and what an Inland client allows them to see.
ALTER TABLE "gaf"."co2_ships"
  ADD COLUMN "sharing" TEXT,
  ADD COLUMN "sharing_at" TIMESTAMPTZ,
  ADD COLUMN "sharing_by" TEXT,
  ADD COLUMN "sharing_company_id" UUID;

-- CreateTable
CREATE TABLE "gaf"."partners" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "schemes" "gaf"."Scheme"[],
    "apis" TEXT[],
    "key_hash" TEXT,
    "key_end" TEXT,
    "key_at" TIMESTAMPTZ,
    "key_by" TEXT,
    "expires_on" DATE,
    "stopped_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "partners_name_key" ON "gaf"."partners"("name");
CREATE UNIQUE INDEX "partners_key_hash_key" ON "gaf"."partners"("key_hash");

-- CreateTable
CREATE TABLE "gaf"."partner_uses" (
    "partner_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "scheme" "gaf"."Scheme" NOT NULL,
    "api" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "partner_uses_pkey" PRIMARY KEY ("partner_id", "day", "scheme", "api")
);
ALTER TABLE "gaf"."partner_uses" ADD CONSTRAINT "partner_uses_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "gaf"."partners"("id") ON DELETE CASCADE ON UPDATE CASCADE;
