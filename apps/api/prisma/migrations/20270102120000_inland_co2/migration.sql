-- CreateTable
CREATE TABLE "gaf"."co2_ships" (
    "vessel_id" UUID NOT NULL,
    "signed_up_on" DATE NOT NULL,
    "default_fuel" TEXT,
    "cemt_class" TEXT,
    "reminder_days" INTEGER NOT NULL DEFAULT 30,
    "reminded_on" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "co2_ships_pkey" PRIMARY KEY ("vessel_id")
);

-- CreateTable
CREATE TABLE "gaf"."co2_trips" (
    "id" UUID NOT NULL,
    "vessel_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "loaded" BOOLEAN,
    "departed_at" TIMESTAMP(0),
    "arrived_at" TIMESTAMP(0),
    "origin" TEXT,
    "destination" TEXT,
    "fuel_start" DECIMAL(10,2),
    "bunkered" DECIMAL(10,2),
    "fuel_end" DECIMAL(10,2),
    "litres" DECIMAL(10,2),
    "km" DECIMAL(10,2),
    "fuel" TEXT,
    "tons" DECIMAL(10,2),
    "passengers" INTEGER,
    "factor" DECIMAL(6,3),
    "co2_kg" DECIMAL(14,3),
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "checked_on" DATE,
    "checked_by" TEXT,
    "key" TEXT,
    "external_id" TEXT,
    "registered_on" DATE NOT NULL,
    "registered_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "co2_trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gaf"."co2_settings" (
    "scheme" "gaf"."Scheme" NOT NULL,
    "compliant_days" INTEGER NOT NULL DEFAULT 120,
    "auto_reminders" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "co2_settings_pkey" PRIMARY KEY ("scheme")
);

-- CreateIndex
CREATE UNIQUE INDEX "co2_trips_external_id_key" ON "gaf"."co2_trips"("external_id");

-- CreateIndex
CREATE INDEX "co2_trips_vessel_id_departed_at_idx" ON "gaf"."co2_trips"("vessel_id", "departed_at");

-- CreateIndex
CREATE INDEX "co2_trips_company_id_idx" ON "gaf"."co2_trips"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "co2_trips_vessel_id_key_key" ON "gaf"."co2_trips"("vessel_id", "key");

-- AddForeignKey
ALTER TABLE "gaf"."co2_ships" ADD CONSTRAINT "co2_ships_vessel_id_fkey" FOREIGN KEY ("vessel_id") REFERENCES "gaf"."vessels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gaf"."co2_trips" ADD CONSTRAINT "co2_trips_vessel_id_fkey" FOREIGN KEY ("vessel_id") REFERENCES "gaf"."vessels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gaf"."co2_trips" ADD CONSTRAINT "co2_trips_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "gaf"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

