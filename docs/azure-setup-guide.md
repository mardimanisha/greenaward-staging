# Green Award platform: Azure manual setup guide (from zero)

> **Not used any more.** On 16 December 2026 the choice became AWS: see [the AWS guide](../../production/docs/aws-setup-guide.md).

This guide covers only what you do by hand in Azure, from creating the account to having every resource ready. Code changes (Blob file store, deploy pipelines, etc.) are done later with Claude; the places where the code will need something from Azure are listed in Part 15 so you know what to note down.

Keep a private **setup log** (password manager secure note) while you go. Each step says **Note down:** for values you must record. Never paste passwords, keys or connection strings into chat or Git.

---

## Links you will need

| Purpose | Link |
|---|---|
| **Start here: sign up for an Azure account** | https://azure.microsoft.com/free |
| Azure portal (all setup happens here) | https://portal.azure.com |
| Set up multi-factor sign-in (Authenticator app) | https://mysignins.microsoft.com/security-info |
| Cost Management and Billing (budgets, invoices) | https://portal.azure.com/#view/Microsoft_Azure_CostManagement/Menu/~/overview |

If a link redirects or does not load, search for "Azure free account" and use the official microsoft.com result.

---

## What you are building

| Piece | Azure service |
|---|---|
| Staff console and Client Portal (static websites) | Static Web Apps (one each) |
| API (NestJS, Node 22, port 4000) | App Service (Linux) |
| Database (schema `gaf`) | Azure Database for PostgreSQL – Flexible Server |
| Uploaded files (application documents, finding responses) | Storage account (Blob) |
| Email to clients and staff | Azure Communication Services Email |
| Secrets | Key Vault |
| Logs, alerts | Application Insights + Log Analytics |
| Sign-in | Stays on Supabase for now (not an Azure task) |

---

# PART 1. Account, tenant and subscription

## 1.1 Decide who owns it
Use a **Green Award organisation email** (for example a shared `azure-admin@greenaward.org`), not a personal mailbox, so the account survives staff changes. You also need:
- A **credit/debit card** (identity check and billing; Azure does not charge until you use paid services).
- A **mobile phone** for the verification code.
- A **company billing address** (and VAT number if invoiced).

## 1.2 Create the account
1. Open **https://azure.microsoft.com/free** and choose **Start free** (or **Try Azure for free**).
2. Sign in with, or create, a **Microsoft account** using the organisation email.
3. Fill in country/region (choose the Netherlands or where Green Award is legally based; this cannot be changed later), name, phone.
4. Verify by phone code, then card.
5. Accept the agreement → **Sign up**.

You get a **free credit period** (typically ~30 days / a set amount) and a "Free trial" subscription. Free trial **cannot run production for long and has quota limits** (for example no email domain limits increase). Plan to upgrade (1.4) before go-live.

> If Green Award already has a Microsoft 365 / Entra tenant (e.g. `greenaward.org`), sign up **with a work account from that tenant** instead, so staff use their normal logins. Ask the IT/domain owner first.

**Note down:** account email, tenant name/ID (Portal → Microsoft Entra ID → Overview), subscription name/ID.

## 1.3 Secure the account immediately
1. Go to https://mysignins.microsoft.com/security-info → add **Microsoft Authenticator** app as MFA, plus a backup method.
2. Portal → **Microsoft Entra ID → Properties → Manage security defaults** → leave **Security defaults = Enabled** (forces MFA for admins).
3. Create a **second administrator** (Portal → Microsoft Entra ID → Users → New user) and give them **Owner** on the subscription (1.5). Two owners avoids lock-out.
4. Store the **recovery/break-glass** details in the organisation password manager (or a sealed envelope).

## 1.4 Upgrade to Pay-As-You-Go
Portal → **Subscriptions** → your subscription → **Upgrade** (or *Subscription → Upgrade to Pay-As-You-Go*). Do this **before** creating production resources. Free credit is kept until it expires.
Optional later: if Green Award has a Microsoft partner/Enterprise Agreement, ask them to move billing there.

## 1.5 Billing and cost safety
1. Portal → **Cost Management + Billing → Billing account → Properties**: set the **billing/invoice contact** and company address, add **tax ID**.
2. **Cost Management → Budgets → + Add**: scope = subscription, monthly amount (your cap, e.g. €150), alerts at 50 %, 80 %, 100 % to two email addresses.
3. **Cost Management → Cost alerts**: confirm anomaly alerts are on.

## 1.6 Register the resource providers (one-off)
Portal → **Subscriptions → your subscription → Settings → Resource providers**. Search each and press **Register** if not "Registered":
`Microsoft.Web`, `Microsoft.DBforPostgreSQL`, `Microsoft.Storage`, `Microsoft.KeyVault`, `Microsoft.Communication`, `Microsoft.Insights`, `Microsoft.OperationalInsights`, `Microsoft.Network`, `Microsoft.ManagedIdentity`.

## 1.7 Choose your conventions
- **Region:** pick one EU region and use it for everything (suggest **West Europe** or **North Europe**). Static Web Apps and Communication Services are "global/EU data location" with their own selector.
- **Names:** `gaf-<thing>-<env>`. Storage and Key Vault must be globally unique, lowercase, no dashes for storage.

| Thing | Production name | Test name (optional) |
|---|---|---|
| Resource group | `gaf-rg-prod` | `gaf-rg-test` |
| PostgreSQL | `gaf-pg-prod` | `gaf-pg-test` |
| Storage | `gafstprod` | `gafsttest` |
| Key Vault | `gaf-kv-prod` | `gaf-kv-test` |
| App Service plan / app | `gaf-plan-prod` / `gaf-api-prod` | `...-test` |
| Static Web Apps | `gaf-console-prod`, `gaf-portal-prod` | `...-test` |
| Log Analytics | `gaf-law-prod` | `gaf-law-test` |
| Communication / Email | `gaf-acs-prod`, `gaf-email-prod` | |

- **Tags** on every resource: `project=greenaward`, `env=prod`, `owner=<name>`.
- **Environments:** do the whole guide for **test** first if budget allows; otherwise only prod and use a separate database inside the same server for testing.

---

# PART 2. Resource group

Portal → **Resource groups → Create**
- Subscription: yours · Name `gaf-rg-prod` · Region (1.7) · Tags (1.7) → **Review + create → Create**.

---

# PART 3. Access control (who can do what)

Portal → **Resource groups → gaf-rg-prod → Access control (IAM) → Add → Add role assignment**.
- Technical admins: **Contributor** on the resource group.
- Read-only observers (managers, auditors): **Reader**.
- Subscription **Owner**: only two people.
Prefer assigning to an **Entra security group** (Entra ID → Groups → New group, e.g. `GAF-Azure-Admins`) than to individuals.

---

# PART 4. Log Analytics and Application Insights (create first, used by the rest)

1. Portal → **Log Analytics workspaces → Create** → `gaf-law-prod`, `gaf-rg-prod`, region.
2. Portal → **Application Insights → Create** → name `gaf-ai-prod`, resource mode **Workspace-based**, workspace `gaf-law-prod`.
3. **Note down:** the Application Insights **Connection string** (Overview page). It goes into the API settings later.

---

# PART 5. PostgreSQL database

Portal → **Azure Database for PostgreSQL flexible servers → Create → Flexible server**

**Basics**
- Resource group `gaf-rg-prod`, Server name `gaf-pg-prod`, Region same, **PostgreSQL version 16**.
- Workload: *Development* (cheaper) for test, *Production* for live.
- Compute + storage: **Burstable B2s** to start; storage **64 GiB**; tick **Storage auto-growth**.
- Availability zone: no preference. High availability: *Off* to start (turn on for prod when budget allows).
- Authentication: **PostgreSQL authentication only**.
- Admin username `gafadmin`, strong generated password (store in password manager).

**Networking** (choose A for the first setup)
- **A. Public access:** tick **Allow public access from any Azure service within Azure to this server**; **+ Add current client IP address** (your office/home IP) so you can run migrations. TLS is always enforced.
- **B. Private access (stricter, prod later):** VNet integration; requires the API in the same VNet (Part 8.8).

**Security / Encryption:** keep defaults (service-managed key).

**Review + create → Create**. Then on the server:
1. **Settings → Databases → Add** → `greenaward`.
2. **Settings → Server parameters** → search `azure.extensions` → tick extensions you will need (ask Claude later which: likely `pgcrypto`, `uuid-ossp`, `citext`) → Save. Do this before running migrations.
3. **Settings → Backup** (or *Overview*): set retention **14–35 days**.
4. **Monitoring → Diagnostic settings → Add** → send *PostgreSQL logs* and *AllMetrics* to `gaf-law-prod`.
5. **Locks → Add** → *Delete* lock `no-delete`.

**Note down:** server host `gaf-pg-prod.postgres.database.azure.com`, port 5432, db `greenaward`, user `gafadmin`, password. The connection string format (used later) is:
```
postgresql://gafadmin:<PASSWORD>@gaf-pg-prod.postgres.database.azure.com:5432/greenaward?sslmode=require
```
URL-encode special characters in the password (`@` → `%40`, `#` → `%23`, etc.).

**Verify:** Server → **Connect** shows your IP allowed; optionally use Azure Data Studio / `psql` with the connection details.

---

# PART 6. Storage account (files)

Portal → **Storage accounts → Create**
- Resource group, name `gafstprod`, region, **Standard**, redundancy **LRS** (use ZRS or GRS for stronger protection).
- Advanced: **Require secure transfer** on; **Allow enabling anonymous access on individual containers: OFF**; minimum TLS **1.2**.
- Networking: public access from selected networks later; start with *Enabled from all networks* and tighten once the API is live.
- Data protection: enable **soft delete for blobs** (14 days), **soft delete for containers**, **versioning**.

After creation:
1. **Data storage → Containers → + Container**: `documents`, public access level **Private**.
2. **Monitoring → Diagnostic settings** (blob) → send to `gaf-law-prod`.
3. **Locks** → Delete lock.
4. **Lifecycle management** (optional): move blobs unused for 90 days to Cool tier.

**Note down:** storage account name, container name. (Keys are not needed if you use managed identity in Part 8.5.)

---

# PART 7. Key Vault

Portal → **Key vaults → Create**
- Name `gaf-kv-prod`, region, Standard, **Permission model: Azure role-based access control**, **soft delete** on, **purge protection** on.

After creation:
1. **Access control (IAM) → Add role assignment**: give yourself and the admin group **Key Vault Secrets Officer**.
2. **Objects → Secrets → Generate/Import**. Create these (names use dashes):
   - `DATABASE-URL` = the connection string from Part 5
   - `SUPABASE-SERVICE-ROLE-KEY` = from Supabase → Project Settings → API keys (service role/secret key)
   - `SUPABASE-JWT-SECRET` = only if the project still uses the legacy secret
   - `SMTP-PASS` = created in Part 9 (add it then)
3. **Monitoring → Diagnostic settings** → send *AuditEvent* to `gaf-law-prod`.
4. **Locks** → Delete lock.

---

# PART 8. API hosting (App Service)

## 8.1 Create
Portal → **App Services → Create → Web App**
- Name `gaf-api-prod`, Publish **Code**, Runtime stack **Node 22 LTS**, OS **Linux**, region.
- Pricing plan: new plan `gaf-plan-prod`, **Basic B2** or **Premium P0v3** for prod (Free/Shared cannot do custom domains with certificates or Always On).
- Monitoring tab: **Enable Application Insights = Yes**, select `gaf-ai-prod`.
- Create.

## 8.2 Runtime settings
App → **Settings → Configuration → General settings**
- **Startup Command:** `node dist/main.js`
- **Always on:** On · **HTTPS Only:** On · **Minimum TLS version:** 1.2 · **HTTP version:** 2.0 · **FTP state:** Disabled.
- **Monitoring → Health check:** path `/v1/health` (confirm the real path with Claude later) → Save.

## 8.3 Managed identity
App → **Settings → Identity → System assigned → On → Save**. **Note down** the Object (principal) ID.

## 8.4 Let the app read secrets
Key Vault `gaf-kv-prod` → **Access control (IAM) → Add role assignment** → **Key Vault Secrets User** → assign to **Managed identity** → select `gaf-api-prod`.

## 8.5 Let the app use the storage account
Storage `gafstprod` → **Access Control (IAM) → Add role assignment** → **Storage Blob Data Contributor** → Managed identity `gaf-api-prod`.

## 8.6 Application settings
App → **Settings → Environment variables → App settings → + Add**. Settings you can set now:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | `4000` |
| `WEBSITES_PORT` | `4000` |
| `CORS_ORIGINS` | `https://console.greenaward.org,https://portal.greenaward.org` |
| `DATABASE_URL` | `@Microsoft.KeyVault(SecretUri=https://gaf-kv-prod.vault.azure.net/secrets/DATABASE-URL/)` |
| `DATABASE_POOL_MAX` | `10` |
| `SUPABASE_URL` | your Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase publishable (anon) key |
| `SUPABASE_SERVICE_ROLE_KEY` | `@Microsoft.KeyVault(SecretUri=https://gaf-kv-prod.vault.azure.net/secrets/SUPABASE-SERVICE-ROLE-KEY/)` |
| `PORTAL_URL` | `https://portal.greenaward.org` |
| `CONSOLE_URL` | `https://console.greenaward.org` |
| `MAIL_TRANSPORT` | `smtp` |
| `SMTP_HOST` | `smtp.azurecomm.net` |
| `SMTP_PORT` | `587` |
| `SMTP_USER` | from Part 9 |
| `SMTP_PASS` | `@Microsoft.KeyVault(SecretUri=https://gaf-kv-prod.vault.azure.net/secrets/SMTP-PASS/)` |
| `MAIL_FROM` | `Green Award <no-reply@greenaward.org>` |
| `MAIL_REPLY_TO_SEA` | `info@greenaward.org` |
| `MAIL_REPLY_TO_INLAND` | `inlandshipping@greenaward.org` |
| `FILE_STORE` | `local` for now (changes later with the code) |
| `AZURE_STORAGE_ACCOUNT` / `AZURE_STORAGE_CONTAINER` | `gafstprod` / `documents` (harmless now; the code will use them later) |

Press **Apply**. A Key Vault reference shows a green tick once the secret exists and step 8.4 is done.
Until the Blob code exists, keep App Service **scale-out at 1 instance**.

## 8.7 Outbound access to Postgres
If Part 5 used public access, nothing more is needed (Azure services allowed). If you prefer tight rules, add the app's **Networking → Outbound addresses** as firewall rules on the Postgres server instead.

## 8.8 (Later, for production hardening) private network
1. **Virtual networks → Create** `gaf-vnet-prod` with two subnets: `snet-app` (delegated to `Microsoft.Web/serverFarms`), `snet-db` (delegated to `Microsoft.DBforPostgreSQL/flexibleServers`).
2. Recreate or migrate Postgres with private access in `snet-db` (Part 5 option B), App → **Networking → VNet integration** → `snet-app`.
3. Add private endpoints for Storage and Key Vault if required by policy.

## 8.9 Deployment channel (prepare now, code later)
App → **Deployment → Deployment Center** → Source: **GitHub** → authorise → select the `greenawards` repo and `main` branch. Leave the workflow for Claude to edit later. Alternatively, use **Deployment slots** (Standard+ tier) for a `staging` slot.

---

# PART 9. Email (Azure Communication Services)

1. Portal → **Communication Services → Create** → `gaf-acs-prod`, `gaf-rg-prod`, **Data location: Europe**.
2. Portal → **Email Communication Services → Create** → `gaf-email-prod`, Europe.
3. **Provision domains → Add domain → Azure managed domain** for first testing (looks like `xxxx.azurecomm.net`).
4. For production: **Add domain → Custom domain** → enter `greenaward.org` (or a subdomain such as `mail.greenaward.org`).
   - Azure displays a **TXT** (domain verification), **SPF** (TXT) and **two DKIM CNAME** records.
   - Add them at the DNS host for `greenaward.org` (whoever manages DNS), then click **Verify** for Domain, SPF and DKIM until all are green.
   - Also add a **DMARC** TXT record: name `_dmarc`, value `v=DMARC1; p=none; rua=mailto:<mailbox>` (start with `p=none`, tighten later).
5. In `gaf-acs-prod` → **Email → Domains → Connect domain** → choose the verified domain.
6. In the domain → **MailFrom addresses** → add `no-reply` (display name "Green Award"). The `MAIL_FROM` setting must use this address.
7. In `gaf-acs-prod` → **Settings → SMTP Usernames → Add SMTP Username**: choose or create an Entra application, create a **client secret** (**copy it immediately**; it is shown once), grant it the *Communication and Email Service Owner* role as the wizard suggests.
8. **Note down:** SMTP username, secret. Add the secret to Key Vault as `SMTP-PASS` (Part 7), set `SMTP_USER` in the App Service (8.6).
9. **Quota:** new Azure email resources have low send limits. Request an increase: ACS → **Help + support → New support request → Service and subscription limits (quotas) → Email**, before sending certificates/reminders to many people.

---

# PART 10. Static Web Apps (staff console and portal)

Do the console first; repeat for the portal (`gaf-portal-prod`). Keep the portal unannounced until you decide to show it to clients.

Portal → **Static Web Apps → Create**
- Resource group, name `gaf-console-prod`, plan **Standard** (Free is fine for tests), region (nearest), source **GitHub** → authorise → org/repo `greenawards`/branch `main`.
- Build presets: **Custom**. You can leave app/output locations as Claude will set them when editing the workflow later; use the placeholder app location `gaf-platform/apps/web` and output `out` (portal: `gaf-platform/apps/portal`, `out`).
- Create. Azure adds a workflow file to the GitHub repo and a **deployment token** secret in GitHub; do not delete it.

**Settings to prepare in GitHub** (repo → Settings → Secrets and variables → Actions → **Variables**): add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL` (`https://api.greenaward.org`), `NEXT_PUBLIC_PORTAL_URL` (`https://portal.greenaward.org`). These are not secrets (they are visible in the browser); **never add the Supabase service-role key here**.

**Note down:** each Static Web App's default hostname (e.g. `happy-sea-123.azurestaticapps.net`).

---

# PART 11. Domains, DNS and TLS certificates

Ask the DNS owner for access to `greenaward.org` (or move it to **Azure DNS**: Portal → *DNS zones → Create* → copy the 4 name servers to the registrar).

| Name | Type | Value |
|---|---|---|
| `console` | CNAME | console Static Web App default hostname |
| `portal` | CNAME | portal Static Web App default hostname |
| `api` | CNAME | `gaf-api-prod.azurewebsites.net` |
| `asuid.api` | TXT | **Custom domain verification ID** (App Service → Custom domains) |
| email records | TXT/CNAME | from Part 9 |

Then:
1. Each Static Web App → **Settings → Custom domains → + Add** → enter the host name → validate (CNAME). A free managed certificate is created automatically (can take 10–15 min).
2. API App Service → **Settings → Custom domains → Add custom domain** → host `api.greenaward.org` → validate.
3. Same page → **Add binding** → TLS/SSL type **SNI SSL**, certificate **App Service Managed Certificate (Create)**.
4. In Supabase (not Azure): **Authentication → URL Configuration** → add `https://console.greenaward.org` and `https://portal.greenaward.org` to **Site URL / Redirect URLs**.

---

# PART 12. Monitoring and alerts

1. API App Service → **Monitoring → Application Insights** confirm on (from 8.1).
2. **Monitor → Alerts → Create → Alert rule** (action group = email to two people, create it in the wizard):
   - API: *Http 5xx* greater than 5 in 5 minutes
   - API: *Health check status* below 100 %
   - Postgres: *CPU percent* above 80 % for 15 min; *Storage percent* above 80 %
   - Storage: *Availability* below 99 %
3. **Application Insights → Availability → Add Standard test**: URL `https://api.greenaward.org/v1/health`, every 5 min, 3 locations, alert on failure.
4. **Diagnostic settings** exist for Postgres, Storage, Key Vault (Parts 5–7); also App Service → *Diagnostic settings* → send *AppServiceHTTPLogs*, *AppServiceConsoleLogs* to `gaf-law-prod`.
5. **Log Analytics** → Usage and estimated costs → **Daily cap** (e.g. 1 GB) to avoid log cost surprises.

---

# PART 13. Backups, recovery and protection

- **Postgres:** automatic backups on (Part 5). Do one **test restore**: server → **Overview → Restore** → new server name `gaf-pg-restore-test`, point-in-time → check, then **delete it** to avoid cost.
- **Storage:** soft delete and versioning on (Part 6).
- **Key Vault:** soft delete + purge protection on (Part 7).
- **Resource locks:** Delete locks on `gaf-pg-prod`, `gafstprod`, `gaf-kv-prod` (done in Parts 5–7).
- **Microsoft Defender for Cloud** (optional): Portal → Defender for Cloud → Environment settings → subscription → enable plans for *App Service*, *Storage*, *Databases* (paid; review price).
- **Azure Policy** (optional): assign built-in policies "Allowed locations" (EU regions only) and "Require tag".

---

# PART 14. Cutover plan (database and email) — manual part

1. Everything above created and checked on **test** (or a scratch database `greenaward_test` on the same server).
2. Agree a short freeze window with staff.
3. Run (Claude/you, from your computer, with your IP allowed on the Postgres firewall) the commands Claude will prepare: apply the migrations, then copy schema `gaf` from Supabase with `pg_dump` and restore it to Azure. Compare row counts.
4. Switch the API's `DATABASE_URL` Key Vault secret to the Azure one and **Restart** the App Service.
5. Smoke test: staff sign-in with authenticator code, dashboard, audits, applications, a test email received (replace `MAIL_REPLY_TO_*` with your own mailbox while testing), a file upload.
6. Keep Supabase read-only for a few weeks, then retire the old staff table.
7. Remove temporary firewall rules (your own IP) when done.

---

# PART 15. Values to hand to Claude for the code work

Gather these (not the secrets themselves; secrets stay in Key Vault):

| Item | Where from |
|---|---|
| Tenant ID, subscription ID | Entra ID overview / Subscriptions |
| Region | Part 1.7 |
| Resource group, App Service name | Parts 2, 8 |
| Static Web App names and default hostnames | Part 10 |
| Storage account and container names | Part 6 |
| Key Vault name and secret names | Part 7 |
| Postgres server host, db name, user (no password) | Part 5 |
| SMTP host/user, sender address | Part 9 |
| Final domains | Part 11 |
| Application Insights connection string location | Part 4 |

Code tasks for later (with Claude): Blob file store, deployment workflows for API and both web apps, health path confirmation, migrations/extensions list, AWS wording clean-up, and, separately, whether to move staff sign-in from Supabase to Entra ID.

---

# Final checklist

- [ ] Azure account on an organisation email, MFA on, second Owner added
- [ ] Upgraded to Pay-As-You-Go, budget alerts set, billing contact and tax ID entered
- [ ] Resource providers registered, naming and tags agreed
- [ ] Resource group, access roles through an admin group
- [ ] Log Analytics and Application Insights
- [ ] PostgreSQL server, database, extensions, backups, firewall, lock
- [ ] Storage account, private `documents` container, soft delete, lock
- [ ] Key Vault with secrets, RBAC, purge protection
- [ ] App Service with identity, vault and storage roles, settings, health check, HTTPS only
- [ ] Communication Services email domain verified (SPF, DKIM, DMARC), SMTP user, quota request
- [ ] Two Static Web Apps created and linked to GitHub
- [ ] DNS records, custom domains, certificates; Supabase redirect URLs updated
- [ ] Alerts, availability test, log cap
- [ ] Restore test done and test server deleted
- [ ] All passwords/keys only in Key Vault or the password manager
