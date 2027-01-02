-- The one-time token in a client's invitation to the portal.
ALTER TABLE "gaf"."client_contacts" ADD COLUMN "invite_token" UUID;
CREATE UNIQUE INDEX "client_contacts_invite_token_key" ON "gaf"."client_contacts"("invite_token");
