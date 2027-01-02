-- The client's side of the yearly GHG label: the data as the client sent it, who answered about publishing, and which company the record belongs to.
ALTER TABLE "gaf"."ghg_records"
  ADD COLUMN "sent" JSONB,
  ADD COLUMN "sent_on" DATE,
  ADD COLUMN "sent_by" TEXT,
  ADD COLUMN "consent_by" TEXT,
  ADD COLUMN "company_id" UUID;

ALTER TABLE "gaf"."ghg_records" ADD CONSTRAINT "ghg_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "gaf"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "ghg_records_company_id_idx" ON "gaf"."ghg_records"("company_id");
