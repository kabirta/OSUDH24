# Osudh24

React + TypeScript + Vite frontend with a Node.js API. Development uses persistent SQLite; production runs the frontend and API on Vercel with hosted Neon PostgreSQL.

## Run locally

Requires **Node.js 22.x, version 22.13 or newer**, and pnpm. The backend uses Node’s built-in `node:sqlite` module locally, which emits an experimental API warning on Node 22. The storefront can run without provider credentials; Google and mobile sign-in require the Firebase and MSG91 settings described below.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

One command starts both services:

- Website: http://localhost:5173
- API health: http://127.0.0.1:3001/api/health
- SQLite database: `data/osudh24.sqlite` (created and seeded automatically)

For local Google sign-in, use `http://localhost:5173` consistently. Firebase authorizes hostnames separately; `127.0.0.1` needs its own authorized-domain entry.

Stop both services with Ctrl+C. Both bind to the local computer. Vite proxies `/api` to the backend, so the frontend uses the same origin and sends its guest session cookie automatically. The website port is fixed; startup reports an error if 5173 is already occupied.

Optional configuration: copy `.env.example` to `.env`, then change `API_PORT` or `DATABASE_PATH`. Leave `DATABASE_URL` empty to use local SQLite; setting it selects PostgreSQL. Restart after changing these values. `data/` and local environment files are ignored by Git. A custom database path should also be kept out of version control.

Individual services for development:

```sh
pnpm dev:server
pnpm dev:client
```

For a built version, stop the development API first and run:

```sh
pnpm build
pnpm start
```

The Node server serves both `dist/` and `/api` at http://127.0.0.1:3001. `pnpm preview` is also available on port 4173 while a separate API server is running.

## Admin console

Open `/admin` to manage products, doctors, orders, appointments and prescription files. Sign in using the existing Google or mobile flow. An account without permission sees its immutable account ID. Add that ID to the server-only `ADMIN_USER_IDS` environment variable (comma-separated for multiple administrators), then restart the local server or redeploy on Vercel and retry. Alternatively, set server-only `ADMIN_GOOGLE_EMAILS` to a comma-separated list of verified Google emails. An authorized Google account is created on its first successful Google sign-in; editing a delivery email never grants this permission. Access is denied by default. Editable profile email addresses cannot grant access.

Administrators can create and edit products/doctors, archive or restore catalog entries, update order statuses, reschedule or cancel appointments, download prescriptions, record review statuses/notes, and permanently delete prescription files after confirmation. Archived products are removed from carts and cannot be purchased; archived doctors cannot receive new bookings. Historical records remain available. Delivered/cancelled orders cannot be reopened; customers cannot cancel shipped/delivered orders. Prescription review is administrative only and does not authorize dispensing or enable payments, fulfilment or live consultations.

`GET /api/admin` returns the protected operations data. All `/api/admin/*` routes enforce the authenticated account allowlist, same-origin protections and no-store caching. Prescription review metadata is persisted in a separate table for both SQLite and PostgreSQL.

### Bulk product image importer

Open **Admin → Products → Bulk import images** to attach a primary photo to each medicine or wellness product. Choose or drop up to **100 JPG, PNG or WebP files**, each up to **4 MiB**. Use product photos you own or have permission to reuse.

The importer previews files locally before uploading. Filenames such as `product-123.jpg`, `123.jpg` or `123__package-front.png` suggest product ID 123. Exact medicine-name filenames can suggest a match; spelling guesses never assign a medicine automatically. Duplicate names, duplicate filenames, conflicting product assignments and unrecognized files require review. Each selected medicine shows its catalog ID, brand, composition and pack size. Review the package, strength and pack before confirming the batch. Existing custom photos require an explicit replacement choice.

For a prepared catalog, download the mapping template, edit its filenames and import the CSV:

```csv
filename,product_id,alt_text
product-1.jpg,1,Product package front
```

The `alt_text` column is optional; quoted commas and multiline descriptions are supported. Import at most 100 mapping rows at a time. Each uploaded file is sent separately, with progress and a result per row. Stop cancels the current request and remaining queue; already saved photos remain saved. Retry failed rows without uploading completed rows again. If the server saved an upload before a connection failed, its stable upload identifier makes an unchanged retry safe. A conflicting image edit or a change to the reviewed medicine identity requires refreshing and reviewing the product again.

The server verifies administrator access, actual image type, file size and decoded dimensions. It accepts still JPEG/PNG/WebP images of up to 20 megapixels, rotates them correctly, removes input metadata and creates a WebP image no larger than 1600 × 1600 pixels and 2 MiB. SVG, animated images and remote image URLs are not imported. Images and product associations persist in the existing SQLite/PostgreSQL database; there is no dependency on Vercel's temporary filesystem or another storage service. Image bytes contribute to database storage and traffic, so object storage is an appropriate future step for a substantially larger catalog.

Uploaded photos appear on storefront cards and search results. Price and display edits preserve the managed photo. Changing the medicine's name, category, pack size, brand, manufacturer or composition clears its uploaded photo for review, so an old package image does not silently remain attached to changed medicine details. Replacing or removing a photo atomically updates the product and releases the previous image bytes; small private upload receipts remain for retry protection. Keep the `product_images` table with the product catalog in database backups. Image assets are public product content served at immutable, versioned `/api/product-images/{imageId}` URLs with ETag/HEAD support. Account data and prescription images remain separate from product photos.

API: `PUT /api/admin/products/{id}/image` uploads one raw image, and `DELETE` removes the reviewed photo. Both require the existing administrator session/account guard, the expected current image ID and the reviewed product identity. Image writes also queue the existing catalog index update; Elasticsearch results load current photo references from the database.

### Import the collected Tata 1mg catalog locally

`pnpm catalog:import-local` validates the collected `matched` records in `data/reference/1mg/product-details/full/metadata.sqlite` against the saved `data/exports/catalog-685962` product and image ledgers. Dry-run is the default. Stop the local API before running `pnpm catalog:import-local --apply`. The command only writes the existing local `data/osudh24.sqlite`; it does not load `.env`, contact a provider or migrate the production database. It creates a consistent private SQLite backup under `data/backups` before applying changes and writes aggregate results to `data/local-catalog-import/latest.json`.

Source category and SKU identify each product. Repeated imports reuse its local ID, preserve existing products/accounts/orders/carts, and skip imported products edited locally since their last import. Pending, failed and unavailable source captures are excluded. Exact source prices retain paise; missing sale prices use a clearly labeled MRP, and products without either price show **Price unavailable**. Captured stock is a source observation, not Osudh24 inventory. Imported products start with demo ordering disabled; an administrator can review them and explicitly enable demo ordering when numeric local prices are set.

Downloaded AVIF files remain in the existing archive at `data/reference/1mg/images` (which may be a symlink to `Desktop/PRODUCT IMG`). No image bytes are copied into the database. The importer verifies exact source associations, file size, AVIF headers and SHA-256 checksums before registering allowlisted image URLs. Keep the archive at that location for photos to work. Cards and **View details** show the primary image, gallery, available factual description, pack, composition, manufacturer and dated source price/stock observations. Existing managed uploads take precedence. The public detail API is `GET /api/products/{id}`; imported assets use `/api/catalog-images/{imageId}`. Account data and raw source records are excluded from these responses.

Catalog browsing and brand directories are paginated, and bootstrap returns at most 50 initial products plus any saved cart items. After an import, reindex Elasticsearch against the same **local SQLite database and local index**, overriding any production settings in `.env`:

```sh
DATABASE_URL= DATABASE_PATH=data/osudh24.sqlite ELASTICSEARCH_INDEX=osudh24-products-local-v1 NODE_ENV=development VERCEL= pnpm search:reindex --max-batches 1000
```

### Publish the collected catalog to Vercel and Neon

Product image bytes live in a public Vercel Blob store; Neon keeps products, provenance, image metadata and registered object URLs. `CATALOG_IMAGE_ORIGIN` must name that store's exact HTTPS origin. The existing `/api/catalog-images/{imageId}` routes validate ownership and the canonical hash path before redirecting to Blob. Local records without an object URL continue to use the local archive.

`scripts/upload-catalog-images.mjs` validates every registered local AVIF before uploading. Supply its server-only Blob credentials through a private environment file, then run with the configured image origin. Dry-run is the default. Apply uses immutable filenames, refuses overwrites, verifies existing objects, saves durable checkpoints, and validates the final object inventory before writing `data/catalog-release/blob-manifest.json`. The optional `--concurrency` and `--requests-per-second` settings bound transfer activity.

`scripts/publish-tata-catalog.mjs` requires only an explicit direct `PUBLISH_DATABASE_URL` for the intended Neon branch. It never loads `.env` or copies accounts, authentication, orders, carts or private uploads. Test on an isolated branch first. Dry-run reviews the local SQLite catalog and complete upload manifest; apply requires that report's `--baseline` and `--source-hash`. Changed target data aborts the transaction, source keys retain stable target IDs, and existing original products and manual edits are preserved. Products, gallery references, provenance, hash receipts and search updates commit together using bounded bulk statements.

Stage a production Vercel build with `--skip-domain`, verify it, apply the reviewed production catalog plan and index that same target catalog in its designated Elasticsearch index, then promote the tested build. Keep private release files under ignored `data/`; both `data/` and workbook `outputs/` are excluded from Vercel uploads. Existing production authentication secrets stay in Vercel.

### Continue collection and publish bounded batches

`pnpm catalog:sync --config data/catalog-sync/config.json --once` previews the next batch without provider access or catalog writes. Add `--apply` to import it, upload verified photos, publish to the explicitly configured staging and production databases, verify exact stored prices/source facts/galleries, and drain each target's search outbox. Omit `--once` for the resumable worker. Metadata collection runs separately; catalog updates become visible through the existing Vercel API without rebuilding the frontend for every batch.

The private configuration names the metadata SQLite file, read-only live image ledger, existing local app database, exact Blob origin, private credential-file paths, approved direct Neon hostnames, separate search indexes and storage budgets. Credential files must be readable only by the owner. The worker reads only the provider settings it needs. Do not commit these files or put credentials in command arguments. Its aggregate progress is saved in `data/catalog-sync/status.json`; reviewed plans and verification results are retained by batch under `data/catalog-sync/batches/`.

Each batch contains at most 1,000 exact source SKU identities. New matched products with downloaded photos are prioritized, then previously imported products are checked for additional gallery photos. Shared photos retain each verified product association. Pending/error source records and missing photos are never fabricated. Local imports reuse a single consistent private backup for the sync run, preserve manual edits, and commit in bounded transactions. Publication retains stable production IDs and aborts on conflicting manual edits. Successful batch checkpoints are recorded only after staging, production, content verification and search indexing all succeed; retrying an interrupted batch is safe.

The image uploader and publisher also accept `--source-keys PATH`, containing a JSON array of 1–1,000 distinct `tata1mg:drugs:ID` or `tata1mg:otc:ID` keys. Scoped uploads reuse a streamed durable global receipt journal and a rebuildable SQLite receipt index, write a bounded batch manifest and verify only the selected remote assets. Scoped publication reads only that cohort and shared-image owners while checking global counts and ID allocation. Catalog hashing streams canonical bytes so it does not construct a multi-gigabyte string. `pnpm search:reindex --pending-only` indexes existing outbox changes without requeuing the entire catalog; creating a new index still queues all products.

The existing **35 GB allocated archive cap** and **12 GiB free-space reserve** remain in force. The sync worker also reserves room for its next local batch and enforces an explicit database budget across staging, production and retained recovery branches. On the current Neon Free project this budget is 1 GiB; publishing pauses before that limit while independent collection can continue. It never changes a provider plan or spending limit. Image downloads may be paused to leave room for metadata and local database growth, then resumed when the protected disk reserve permits. Admin product management uses server-side search and pages of 100 products (maximum 200); image imports apply to the displayed page.

### West Bengal delivery coverage

Every valid West Bengal delivery PIN in the bundled India Post directory is accepted, including when no area labels are configured. PINs in other states or union territories, and unknown PINs, are rejected with: **Delivery is currently unavailable in your location. We only deliver within West Bengal.** The same shared PIN membership check runs in the frontend and backend. Postal-circle prefixes are not used: Sikkim and the Andaman and Nicobar Islands are outside coverage even though they share the West Bengal postal circle.

The storefront location selector checks availability before saving a PIN. Checkout checks the actual delivery-address PIN inside the order transaction, independently of the selected header location, typed city name or browser validation. Rejected orders preserve the cart, profile and order history. Customers can still browse, save profile details, and book consultations outside West Bengal. Coverage is based on the delivery-address PIN; the customer does not have to be physically in West Bengal to order to an eligible address. Existing orders and idempotent checkout retries remain available.

**Admin → Delivery areas** now stores optional West Bengal area labels, for example `700001, Central Kolkata`. Adding or removing labels does not change statewide coverage. `PUT /api/admin/delivery-areas` retains its existing `{ areas: [{ id: '700001', name: 'Central Kolkata' }] }` format and atomically replaces up to 100 labels. It requires admin access and rejects duplicate, malformed, unknown or outside-state PINs. Labels persist in SQLite/PostgreSQL and remain available as `deliveryAreas` in bootstrap responses for compatibility.

The shared postal snapshot and its source metadata are in `shared/west-bengal-pins.json`: 1,131 geographic PINs from the Department of Posts' [official directory CSV](https://data.gov.in/sites/default/files/dataurl03122020/pincode.csv), supplemented by official postal-office lists and a government-enterprise delivery address where the CSV omits an allocated PIN. Attribution, source checksums, corrections and evidence are retained in the file. Non-geographic Army postal routing codes are outside civilian state coverage. Refresh from the [official directory](https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month) when allocations change; filter by state and check inconsistent records against their postal division, rather than accepting the West Bengal postal circle as the state. This is a verified snapshot, not a real-time postal registry: new or unverified allocations stay unavailable until the snapshot is updated. No external lookup service is needed during checkout.

### Current location for delivery addresses

The header PIN selector, profile and checkout offer **Use current location**. This requests a fresh, one-time browser position only after the customer clicks. It requires HTTPS or localhost and browser location permission. The browser calls [BigDataCloud's client-side reverse geocoder](https://www.bigdatacloud.com/docs/free-api/free-reverse-geocode-to-city-api) directly; no API key or server configuration is needed. The provider receives coordinates and the requesting IP address and uses those signals to improve its location data. GPS coordinates are not saved in the Osudh24 profile or order.

In the header selector, a successful lookup fills the detected PIN and shows the area for review. The customer must select **Check & save PIN** to persist it; location lookup never saves automatically. Missing PINs and denied permission keep manual entry available. Choosing a sample PIN, typing, cancelling or closing the dialog discards a pending lookup. The selector also ignores late results after an account switch, and a completed save from a closed selector cannot dismiss another dialog.

The lookup suggests the detected area, city and West Bengal PIN when available. Detected locations outside West Bengal show the same delivery-unavailable message. It does not identify a house, flat or street. Customers review or enter those details before saving or ordering; incomplete lookup results never replace a saved address with empty values. Denied permission, inaccurate positions, unsupported locations and lookup failures keep manual entry available. Editing the form, cancelling or closing the dialog discards an unfinished lookup. The server validates the actual delivery-address PIN independently of GPS.

The free provider accepts only current, consented browser/device locations. Do not proxy it through the backend or use stored, fabricated or bulk coordinates. Automated tests use stubbed location and HTTP responses and never send test coordinates to the provider.

### Storefront features

- Product and fictional doctor catalogs are seeded into the database and loaded through the API.
- Cart quantities are saved on the server, with a limit of 99 per product.
- Account profiles and delivery PIN codes survive refreshes and server restarts. Google and verified mobile identities restore the same account in another browser.
- Checkout reads the saved cart, validates contact/address fields and calculates prices on the server. `WELCOME10` gives a 10% demo discount. Demo delivery is ₹49 below ₹499 after discounts and free at or above ₹499.
- Order creation saves the profile and order and empties the cart in one transaction. An idempotency key prevents duplicate orders when a checkout is retried. Orders can be cancelled from Profile.
- Appointments use server-provided dates/times in India Standard Time. A database constraint prevents duplicate reservations for the same doctor/date/time. Cancelling releases the slot.
- Prescription JPG, PNG and PDF files are uploaded to the database, limited to 10 MiB each, 20 files and 50 MiB per account. The API checks the content signature. Profile lists private downloads and deletion controls.
- App news signup saves the email address; email delivery is not connected.
- Clearing profile/history removes saved contact details, orders, appointments, prescriptions, saved PIN and signup. The cart and verified sign-in identities stay.

Loading states, disabled submit buttons and visible errors reflect actual API results. A failed request does not show a successful checkout or booking.

## Medicine, composition and brand search

The storefront searches product names, brands, compositions, manufacturer names and catalog aliases using Elasticsearch. It supports spelling mistakes, transposed letters, partial final words, category/brand filters and paginated results. Numeric strengths and number/unit pairs remain exact: a search for `500 mg` does not relax that strength to `650 mg`. Search suggestions are names from matching active catalog products. A matching composition or a similar name does not establish therapeutic equivalence.

Under **Admin → Products**, enter the optional **Brand**, **Manufacturer**, **Composition** and **Search aliases** fields. Composition and aliases accept comma-separated values; quote a value containing a comma. Existing products continue to work with blank metadata. No brands or medicine compositions are inferred or added to the sample catalog. The A–Z brand directory shows actual active catalog brands and counts, and remains available when Elasticsearch is offline.

### Set up hosted Elasticsearch

The Vercel frontend/API connect to an external Elasticsearch deployment. Keep the existing Neon database for accounts, orders and the authoritative product catalog.

1. In [Elastic Cloud](https://cloud.elastic.co/), create an **Elasticsearch** project, for example `osudh24-search`. Choose a region near the Vercel function and review the provider's pricing before enabling paid capacity.
2. Open the project's connection details. Copy the **Elasticsearch endpoint** and create a **project API key**. The organization/Cloud management API key is a different credential. See Elastic's [endpoint and API-key guide](https://www.elastic.co/docs/solutions/search/set-up/api-key-and-endpoints).
3. Add `ELASTICSEARCH_URL` and `ELASTICSEARCH_API_KEY` to the ignored local `.env`. Use the HTTPS Elasticsearch endpoint, without credentials or query parameters in the URL. The key stays server-only; never prefix it with `VITE_`.
4. Restart `pnpm dev`, then run `pnpm search:reindex` to index the configured database's public catalog. The command prints counts, never credentials or customer records. For a large catalog, use `pnpm search:reindex --max-batches 10000` (100 products per batch).
5. Add the same server-only variables to the intended Vercel environment and redeploy. Set `ELASTICSEARCH_INDEX=osudh24-products-production-v1` for Production. Use a separate Preview database and `osudh24-products-preview-v1` for Preview. Local development defaults to `osudh24-products-local-v1`. Run indexing against the intended database/environment; a local SQLite reindex does not index the production Neon catalog.

Use a key restricted to the intended index, with `read`, `write`, `create_index`, `view_index_metadata` and `maintenance` privileges. The bulk reindex command uses `maintenance` for its final [index refresh](https://www.elastic.co/docs/api/elasticsearch/operation/operation-indices-refresh). The application creates its strict catalog mapping automatically. It refuses an existing index with a different schema and never deletes an entire index. Change to a new versioned index name and reindex when introducing an incompatible mapping. The optional `ELASTICSEARCH_INDEX` must be a single concrete index name. Persistent Elasticsearch storage is managed by Elastic, while the API remains on Vercel.

Admin product writes queue durable database revisions in the same transaction. Searches retry pending indexing in bounded batches outside database transactions; `search:reindex` explicitly drains the queue. Provider failures preserve pending updates. External document versions prevent an older indexing request from replacing a newer update. Search result details and prices are loaded from the current database; archived or deleted products are excluded even if an index is temporarily stale. An initial text search also initializes a new index, but indexing explicitly before launch avoids first-search setup latency.

The reindex CLI uses batches of 500 by default (`--batch-size 1..500`), retries transient provider failures up to three times, and refreshes only its configured index after the bulk writes finish. Outbox entries remain pending until the refresh succeeds. Interactive search updates keep their usual refresh behavior.

Only public product fields are indexed. Profiles, authentication identities, phone numbers, orders and prescription files are excluded. Text searches are sent to the configured Elasticsearch service for matching; the application does not store a search-history table. Elastic project logging/retention is controlled in your provider account.

Without valid Elasticsearch settings, browsing, brand filtering, carts and authentication continue to work. A text search shows a retryable unavailable message instead of pretending there are no matches. There is no alternate local fuzzy engine.

Public, same-origin API routes (no account required):

- `GET /api/search?q=paracetmol&brand=Example&category=All&limit=20&offset=0` returns `{products,total,query,engine,suggestions,limit,offset}`. `engine` is `elasticsearch` for a text query and `catalog` for empty-query browsing. Search is limited to 120 characters and pages to 50 products; text-search offsets are limited to 1000, catalog-browse offsets to 1,000,000.
- `GET /api/brands?q=cip&limit=100&offset=0` returns `{brands:[{name,count}],total,limit,offset}` from active catalog metadata. Brand names can be searched and loaded in pages without Elasticsearch.

Run `pnpm test` and `pnpm build` for the automated checks. Tests use temporary databases and mocked provider responses by default; they never index the production database or contact authentication/SMS providers. To verify the query against a disposable local Elasticsearch instance, run `TEST_ELASTICSEARCH_URL=http://127.0.0.1:9200 node --test server/elasticsearch-live.test.mjs` (optional `TEST_ELASTICSEARCH_API_KEY`). This opt-in test uses a randomly named synthetic catalog index, removes only that index afterward, and never reads application Elasticsearch credentials or the application database.

## Google and mobile sign-in

Fill the ignored `.env` file using the fields in `.env.example`, then restart `pnpm dev` (or rebuild and restart `pnpm start`). Empty settings disable the corresponding provider with a clear message; there are no demo tokens or bypass codes.

### Firebase Google sign-in

1. In your Firebase project, register a Web app. Copy its configuration from Project settings into `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID`.
2. Enable **Google** under Authentication → Sign-in method and set the support email. Add `localhost` and `127.0.0.1` to Authentication → Settings → Authorized domains for local testing. Use the same hostname consistently.
3. Configure the backend with the matching `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` from a service account for that project. In `.env`, quote the private key and use literal `\n` for line breaks. Alternatively, set `GOOGLE_APPLICATION_CREDENTIALS` to the service-account JSON file path.
4. Restart the services. Use **Sign in → Continue with Google**. Allow the browser’s sign-in popup.

The `VITE_FIREBASE_*` and `VITE_MSG91_*` settings are public browser configuration. Keep the service-account private key and MSG91 auth key in server-only variables. Do not add a `VITE_` prefix to them. Service-account JSON files should stay outside version control.

The browser obtains a Firebase ID token, and the backend verifies it with the Firebase Admin SDK, including revocation and Google-provider checks, before issuing its own session. Firebase browser state is held in memory and cleared after the exchange. See the official [Google sign-in guide](https://firebase.google.com/docs/auth/web/google-signin) and [ID token verification guide](https://firebase.google.com/docs/auth/admin/verify-id-tokens).

### MSG91 mobile OTP

The sign-in panel supports the **MSG91 OTP Widget** supplied by the client-side integration snippet.

1. Copy `widgetId` to `VITE_MSG91_WIDGET_ID` and `tokenAuth` to `VITE_MSG91_TOKEN_AUTH` in `.env`. These two values are intended for the browser. Keep the widget configured for **web** integration and allow your local website domain in its settings if domain restrictions are enabled.
2. Put your private MSG91 **Authkey** in `MSG91_AUTH_KEY`. This is a separate credential from `tokenAuth`. Find it under Authkey or the widget's Server-side integration section. Keep it server-only. Allow the backend's outgoing IP if your key has IP restrictions.
3. Configure the widget's SMS channel, approved sender/template and sending credit in MSG91. The widget manages its OTP length, resend policy, captcha and expiry. `MSG91_TEMPLATE_ID` is not needed for the widget.
4. Restart `pnpm dev`. Choose **Sign in → Continue with mobile**, then enter your Indian mobile number and received SMS code in the MSG91 verification popup. For an existing Google account, open **Profile → Add sign-in method** first to connect the phone to the same account.

The MSG91 script loads only when requested, with the official `verify.phone91.com` fallback if `verify.msg91.com` fails. After the widget verifies the code, the browser sends its access token to `/api/auth/msg91`. The server calls MSG91's `verifyAccessToken` endpoint with the private Authkey and uses only the returned, verified phone number to sign in or link. Client-supplied phone numbers never authenticate an account. Tokens are not logged or saved in browser storage; their hashes prevent reuse. A widget success callback alone does not create a session.

A missing Authkey keeps phone sign-in disabled. MSG91 errors and cancelled or failed verification appear in the sign-in panel. Local integration tests use injected provider responses and do not send SMS. Live delivery and sign-in require the real MSG91 account settings and a code entered by the phone owner.

See the official [widget integration guide](https://msg91.com/help/sendotp/how-to-integrate-the-new-login-with-otp-widget/) and [server access-token verification API](https://docs.msg91.com/en/otp-widget/verify-access-token).

For the older **OTP API** flow, leave both `VITE_MSG91_*` fields empty and set `MSG91_AUTH_KEY` plus `MSG91_TEMPLATE_ID` to an approved template containing `##OTP##`. That fallback sends a six-digit code through the backend with five-minute expiry, a 60-second resend cooldown and limited send/verification attempts. See [SendOTP](https://docs.msg91.com/otp/sendotp) and [Verify OTP](https://docs.msg91.com/en/otp/verify-otp).

### Accounts, linking and logout

Browsing, cart changes, delivery PINs and app-news signup remain available without signing in. Profile changes, checkout, appointment booking and prescription upload/download require an authenticated account. A signed-in profile shows verified login identities separately from editable delivery contact details.

To use Google and mobile as two ways into the same account, sign in using the existing method first, then choose **Add sign-in method** in Profile and verify the other method. Changing a delivery email or phone does not change sign-in identity. Accounts are never joined by matching editable email/phone fields; linking an identity already assigned to another account is rejected.

Signing in adopts the current guest’s cart and demo data. Returning accounts keep their history across browsers and server restarts. Signing out revokes the current browser session, clears its account view and starts a new guest session. Other signed-in devices keep their own sessions. Other tabs are notified to refresh account state after sign-in/sign-out.

Random session secrets are kept in HttpOnly, SameSite=Strict cookies; the database stores only hashes. Cookies rotate after authentication. Session expiry does not delete account history. The pre-authentication SQLite schema and guest records are migrated automatically without resetting the database. Earlier browser-only `localStorage` records are not imported.

For an explicitly authorized merge of two existing local accounts, stop the API and run the administration script with the **verified** Google email and mobile identity:

```sh
node scripts/merge-accounts.mjs --google-email owner@example.com --mobile +919876543210
# Review the dry run, then repeat with --apply to perform the merge.
```

The script accepts one Google-only account and one mobile-only account. It creates a private, integrity-checked SQLite backup in `data/backups/` before applying one transaction. The Google account remains canonical; blank profile/settings fields are filled from the mobile account, while conflicting non-empty Google values take precedence. Orders, appointments, prescription files and cart items move together; a combined cart quantity above 99 is rejected without changing either account. Existing authenticated browsers continue with the canonical account after refresh; guest sessions and pending verifications for those owners are invalidated. Both verified sign-in identities then restore the same account. No HTTP endpoint or matching of editable contact fields can trigger a merge.

The server validates input and request origins, uses parameterized SQL, and rate-limits OTP requests and attempts. Vercel deployments require PostgreSQL and issue Secure session cookies; local HTTP development keeps its own SQLite database and cookies.

Payments, fulfilment, pharmacist review, real doctor consultations and reminders remain unconnected. Products, prices and doctors are illustrative; demo orders do not collect money or arrange delivery. The contact email/domain remain proposed brand details. Google Fonts and the Unsplash hero image load externally.

## Deploy on Vercel with Neon

Production: [osudh24-azure.vercel.app](https://osudh24-azure.vercel.app). Both the frontend and API run on Vercel; account data and private prescription bytes persist in Neon PostgreSQL.

Import the repository into Vercel using the Vite preset and **Node.js 22.x**. `vercel.json` installs the pinned pnpm dependencies, runs `pnpm build`, serves `dist/`, and deploys `api/index.mjs` as a native Node function in Singapore (`sin1`). The function handles `/api/*` on the same origin as the website; Vite's development proxy is not used in production. Keep Neon near the function region.

Create a Neon PostgreSQL database and configure these Vercel environment variables for the intended deployment environment:

| Variables | Purpose |
| --- | --- |
| `DATABASE_URL` | Server-only pooled Neon connection URL. Vercel refuses to use local SQLite as production storage. |
| `APP_ORIGINS` | Comma-separated exact HTTPS origins, such as `https://your-project.vercel.app,https://your-domain.example`. No paths or wildcard hosts. Vercel's own deployment/project URLs are also recognized automatically. |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` | Public Firebase web-app settings, embedded at build time. |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Server-only Admin credentials for the same Firebase project. Keep the private key's line breaks, or use literal `\n` escapes. A local service-account file path will not exist on Vercel. |
| `VITE_MSG91_WIDGET_ID`, `VITE_MSG91_TOKEN_AUTH` | Public widget configuration, needed by the browser and the API's provider-readiness check. |
| `MSG91_AUTH_KEY` | Server-only MSG91 credential for verifying widget access tokens. `MSG91_TEMPLATE_ID` is needed only for the older direct OTP fallback. |
| `NODE_OPTIONS=--experimental-require-module` | Required on Vercel for Firebase Admin's ES module dependency. See [Vercel's Node.js module setting](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration#experimental-nodejs-require-of-es-module). |
| `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` | Enables the larger request-body limit when the function prerequisites below are satisfied. |

Keep database URLs and private provider credentials in Vercel's sensitive environment variables. Never prefix them with `VITE_`, put them in `vercel.json`, commit `.env`/service-account files, or include their values in logs. Redeploy after changing environment variables; `VITE_*` changes require a new frontend build. Use a separate Neon branch/database for Preview deployments so previews do not share production account data.

Add the final website hostname to Firebase Authentication's authorized domains. Keep `VITE_FIREBASE_AUTH_DOMAIN` set to the configured Firebase auth handler; it is not automatically the Vercel website hostname. If MSG91 widget tokens or private keys restrict domains/outgoing IPs, configure them for the deployed website/backend.

### Prescription size support

The app accepts files up to **10 MiB**. Enable **Fluid Compute**, select **Performance (4 GB)** in the Vercel project settings, and set `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` before deploying. `vercel.json` sets a 60-second maximum duration; Fluid Compute memory is configured at project level. Vercel's 20 MiB request-body beta requires a Pro or Enterprise plan; the default 4.5 MB cap cannot support the app's full upload allowance. Downloads use streamed responses because the standard response limit remains 4.5 MB. See [Vercel function limits](https://vercel.com/docs/functions/limitations#request-body-size).

After deployment, verify `/api/health`, `/api/bootstrap`, guest cart persistence, Secure/HttpOnly session cookies, and account sign-in/history after refresh. Live SMS verification requires the phone owner's participation.

### Import existing SQLite data

Perform the import **before enabling production traffic**. Stop the local API and create a private, integrity-checked immutable SQLite backup using SQLite's backup or `VACUUM INTO` facility, which includes committed WAL data. Keep that backup unchanged; do not copy only the main file of a running WAL database.

Set `DIRECT_DATABASE_URL` in the ignored local environment to Neon's direct connection URL; the migration CLI prefers it over `DATABASE_URL`. Keep this URL server-only. Preview the import from the backup, review the aggregate counts, then apply:

```sh
node scripts/import-postgres.mjs --source data/backups/before-postgres-import.sqlite
node scripts/import-postgres.mjs --source data/backups/before-postgres-import.sqlite --apply
```

Dry-run is the default. Opening a blank target can initialize its schema and seed catalog, but dry-run does not write account records. Apply requires every target account/authentication table to be empty and rejects repeat imports; it never overwrites existing production data. The source catalog must match the seeded target catalog exactly.

One transaction imports data owners, users, Google/mobile identity links, carts, orders, appointments, and prescription metadata/file bytes. Account IDs and insertion ordering are preserved, generated sequences are advanced, and record hashes and file bytes are verified before commit. Browser sessions, OTP challenges, used widget tokens, and rate limits are excluded, so users sign in again on production. The command prints counts and verification results without contact details, tokens, connection strings, or record IDs. Keep the source backup for recovery; do not re-run the local SQLite account-merge script against PostgreSQL.

## API

Responses and request bodies are JSON except file upload/download. `GET /api/bootstrap` returns session/account state plus catalogs and appointment availability. Data mutations and completed sign-ins return `{ state }`; checkout, booking and upload also return the created `order`, `appointment` or `prescription`. OTP send returns `{ challengeId, expiresAt, retryAfter }`.

| Method | Route | Input / purpose |
| --- | --- | --- |
| GET | `/api/health` | Service/database health |
| GET | `/api/bootstrap` | Catalogs, account/session state and availability |
| POST | `/api/auth/google` | `{ idToken, mode: 'login' or 'link' }` |
| POST | `/api/auth/msg91` | `{ accessToken, mode }`; verifies the MSG91 widget token on the server |
| POST | `/api/auth/otp/send` | `{ mobile, mode }`; returns challenge ID, expiry and resend cooldown |
| POST | `/api/auth/otp/verify` | `{ challengeId, otp }`; consumes the challenge |
| POST | `/api/auth/logout` | Revoke current session and start a fresh guest |
| PUT | `/api/cart/items/:productId` | `{ quantity }`, integer 0–99; zero removes |
| PUT | `/api/profile` | `{ name, email, phone, address, city, pin }` |
| DELETE | `/api/profile` | Clear signed-in profile/history/files; keep cart and login identities |
| PUT | `/api/location` | `{ pin }`, six digits |
| POST | `/api/orders` | `{ profile, coupon }`; `Idempotency-Key` header required |
| POST | `/api/orders/:id/cancel` | Cancel own order |
| POST | `/api/appointments` | `{ doctorId, patient, date, time }` |
| POST | `/api/appointments/:id/cancel` | Cancel own appointment |
| POST | `/api/prescriptions` | Raw file bytes, MIME `Content-Type`, URL-encoded `X-File-Name` |
| GET | `/api/prescriptions/:id/file` | Download own upload |
| DELETE | `/api/prescriptions/:id` | Delete own upload |
| POST | `/api/newsletter` | `{ email }` |

Errors return `{ error: string }` with an appropriate HTTP status. Clients must retain the session cookie. The web client also sends `X-Account-Id` (the current account ID or `guest`) to reject stale writes after another tab switches accounts; this header never substitutes for authentication. Appointment conflicts return 409. Checkout prices/fees submitted by the client are never authoritative.

## Validation

```sh
pnpm test
pnpm build
```

The Node integration tests use temporary databases and real HTTP requests, covering storage, checkout, appointments, uploads and authentication/session behavior. Widget client tests exercise script fallback, token callbacks, timeout and cancellation with a simulated browser. Provider requests are replaced through test-only dependency injection; tests never send live SMS, contact Google or modify the development database. A passing test suite does not verify that your external account settings, SMS template or credit are configured correctly.

PostgreSQL adapter and migration tests are opt-in: set `TEST_DATABASE_URL` to a dedicated test database, then run `pnpm test`. They create and remove randomly named test schemas and do not use the application's `DATABASE_URL`. Without it, hosted tests are skipped; local storage and migration checks still run using temporary SQLite fixtures.

## Code layout

- `api/index.mjs`: native Vercel Node API entry point.
- `server/storage.mjs`: asynchronous SQLite/PostgreSQL adapter, transactions and snapshots.
- `server/`: HTTP routes, schemas, deployment checks, seed catalogs and integration tests.
- `scripts/dev.mjs`: starts/stops the API and Vite together.
- `scripts/import-postgres.mjs`: verified, empty-target-only SQLite-to-PostgreSQL migration.
- `src/components/auth.tsx`: Google and mobile OTP sign-in/linking UI.
- `src/lib/firebase-auth.ts`: lazy Firebase browser token acquisition.
- `src/lib/msg91-auth.ts`: lazy MSG91 widget loader and verification callbacks.
- `src/lib/types.ts`: frontend API types.
- `src/lib/use-backend.ts`: API client, loading/error state and serialized mutations.
- `src/components/commerce.tsx`: cart, checkout, signed-in profile and history.
- `src/components/doctors.tsx`: directory and appointment booking.
- `src/components/ui/`: shared animated components; aliases and `components.json` are configured for shadcn.
- `src/index.css`: Tailwind v4 entry and global styles.

Reduced-motion preferences skip the intro and breathing animation and shorten entrance transitions. The `BreathingText` preview remains in `src/components/ui/demo.tsx`. Vite may report ignored Framer Motion `use client` directives during SPA builds; these do not prevent the production build.
