# SaiCloud AI

Your Memories. Your People. Your Cloud.

A private Next.js application for shared trip originals in Google Drive, with a separately deployed Cloudflare streaming gateway and optional browser face processing. This repository contains real integration code and no demo users or fake media. It is **not connected or deployed** until you supply the configuration below. See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) for verification and remaining work.

## Run locally

Use Node.js 22.14 or newer supported by the pinned Next.js release. On Windows PowerShell use `npm.cmd` if execution policy blocks `npm.ps1`.

```powershell
npm.cmd ci
Copy-Item .env.example .env
npm.cmd run models:install
```

Fill `.env`, using local URLs for development:

```env
APP_URL=http://127.0.0.1:3000
NEXTAUTH_URL=http://127.0.0.1:3000
CLOUDFLARE_WORKER_URL=http://127.0.0.1:8787
```

Generate **three distinct** high-entropy secrets for `AUTH_SECRET`, `TRANSFER_TOKEN_SECRET`, and `GATEWAY_INTERNAL_SECRET`. Generate a separate encryption key. Run the command separately for each value; save secrets only in local ignored `.env` and your provider's secret manager:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

All environment variables are server-only. Do not add `NEXT_PUBLIC_` prefixes to credentials. `CREDENTIAL_ENCRYPTION_KEY` must decode to exactly 32 bytes. Losing it makes the encrypted refresh token unusable; reconnect Drive to rotate.

After MongoDB and OAuth setup:

```powershell
npm.cmd run db:indexes
npm.cmd run dev
```

Open http://127.0.0.1:3000. With no configuration, the landing and sign-in pages render and protected APIs fail closed. This is a setup state, not a working storage demonstration.

For the local transfer worker, create **ignored** `cloudflare-worker/.dev.vars` with `TRANSFER_TOKEN_SECRET` and `GATEWAY_INTERNAL_SECRET` matching `.env`. Start it in another terminal:

```powershell
npx.cmd wrangler dev --config cloudflare-worker/wrangler.toml --var APP_URL:http://127.0.0.1:3000 --var ALLOWED_ORIGIN:http://127.0.0.1:3000
```

Next's CSP derives its exact transfer, thumbnail and media origin from `CLOUDFLARE_WORKER_URL`. Set it to `http://127.0.0.1:8787` for local development. No source edit is needed when switching between a Workers hostname and a custom domain. Use the exact same host in APP_URL and your browser, since mutation Origin checks are exact.

## Google Cloud: user sign-in

1. Create a project in [Google Cloud Console](https://console.cloud.google.com/), configure Google Auth Platform branding/audience, support email, and authorised domain `saikrishna.website`.
2. Create a Web application OAuth client used **only** for sign-in. Set `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.
3. Add JavaScript origins `https://cloud.saikrishna.website` and, for development, `http://127.0.0.1:3000`.
4. Add exact redirect URIs `https://cloud.saikrishna.website/api/auth/callback/google` and `http://127.0.0.1:3000/api/auth/callback/google`.
5. User sign-in requests only `openid email profile`; it never requests a friend's Drive access. Set `ADMIN_EMAIL` to the verified owner email. That account bootstraps the Owner role on first Google sign-in.
6. While the consent screen is in Testing, add every signing-in account as a Google test user. In a trip's Members page, choose **Shareable group link**, select Contributor or Viewer, and create one seven-day link/QR code for the group. Anyone with that valid link can sign in with Google and join automatically; their verified email is recorded as a member. No email entry is required. You can revoke links from Members. **Invite one email address** retains the optional single-recipient mode. The app does not send email on your behalf.

Auth.js/NextAuth 4.24.15 is the stable locked release; its App Router adapter awaits Next's asynchronous headers and cookies APIs. Sessions are encrypted JWT cookies with central user-version invalidation.

## Google Drive: separate storage-owner authorization

1. Enable **Google Drive API** in the project that owns the storage OAuth client.
2. Create a **separate** Web application OAuth client. Add redirect `http://127.0.0.1:8788/callback`. Put its credentials in `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET`.
3. Configure the consent screen and test users for that client; only the storage owner must authorise it. The setup tool requests `https://www.googleapis.com/auth/drive.file`, giving it access only to app-created/authorised files.
4. Set the encryption key, then run:

```powershell
node scripts/authorize-drive.mjs
```

5. Open the printed Google authorization URL and sign in as the account with the existing storage subscription. The local callback verifies OAuth state, exchanges the code, creates private `SaiCloud/Trips` and `SaiCloud/Backups`, and prints an **encrypted** refresh-token configuration value and the Trips folder ID. It never prints the raw refresh or access token. Copy these to `GOOGLE_DRIVE_REFRESH_TOKEN` and `GOOGLE_DRIVE_ROOT_FOLDER_ID`. Run once per connection; repeated setup creates another root tree.
6. Keep the same client ID and encryption key in production. The refresh token is tied to its OAuth client. Do not use an unrelated OAuth Playground client to obtain it.
7. In Drive, verify the root and all parents have **Restricted** sharing; do not place the root under a public/shared folder. The app never adds public permissions. Newly created files inherit parent permissions, so an owner sharing the root outside the app breaks the application's privacy boundary.

Google documents that external apps in **Testing** generally receive refresh tokens expiring after seven days when Drive scopes are requested. Publish the consent app to Production as appropriate; handle any verification requirements shown by Google. Production tokens can still expire or be revoked, become unused, hit per-user/client limits or be constrained by organisation policy. `invalid_grant` requires reconnecting. See [Google token expiration](https://developers.google.com/identity/protocols/oauth2#expiration). Normal user sign-in and storage reconnects remain separate.

Per-trip structure: `<Trips folder>/<trip UUID>/Originals/{Photos,Videos,Other}`, `Thumbnails`, `Previews`. Albums and people associations are virtual metadata and never duplicate originals. The Backups folder is reserved; automatic metadata backup is not implemented.

## Trip creation fails with a storage error

Google sign-in and Drive storage use separate credentials. If sign-in works but `POST /api/trips` or `/api/admin/storage` fails, check the Drive configuration:

- `GOOGLE_DRIVE_REFRESH_TOKEN` must contain the encrypted output of the setup utility, not a raw Google `1//...` refresh token.
- The encrypted token and `CREDENTIAL_ENCRYPTION_KEY` must be a matching pair. Changing or regenerating the key without re-encrypting the token prevents storage access.
- `GOOGLE_DRIVE_ROOT_FOLDER_ID` must be the private, writable Trips folder accessible to the same storage OAuth client. With `drive.file`, an arbitrary existing folder ID may return 404 even if you can see it in the Drive website. The setup utility creates app-owned folders with the correct access.
- After editing these values in Vercel's **Production** environment, redeploy. Local `.env` changes do not update Vercel automatically.

Storage errors now identify raw/encryption-mismatched tokens, rejected OAuth credentials and inaccessible folders without exposing credentials or provider error bodies. The `url.parse()` deprecation warning from authentication dependencies is separate from these configuration failures.

## MongoDB Atlas Free

1. Create an Atlas **Free** cluster in an appropriate nearby region and a least-privilege database user with `readWrite` on `saicloud`.
2. Add development IPs and production connectivity to the network access list. Vercel Hobby has no fixed egress by default; if you must use an open IP allowlist, require a strong unique password and TLS. Choose stricter egress connectivity if you can supply it.
3. Copy the `mongodb+srv://` URI to `MONGODB_URI`, URL-encoding the password. Set `MONGODB_DB=saicloud`.
4. Run `npm run db:indexes` once against that database before serving requests. It creates unique checksums/memberships/jobs and query/TTL indexes. Transactions require a replica set; Atlas provides one. A standalone local mongod is insufficient.
5. Configure usage alerts. [Atlas Free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) constrain database size, throughput, connections and transfer. Five TB of Drive capacity does not fit unlimited face metadata in Atlas Free. The app uses small connection pools, binary embeddings, 30-day audit TTLs and two-minute rate-limit TTLs. Monitor actual usage and disable processing before filling the database.

## Cloudflare Worker deployment

The repository root owns the lockfile and dependencies; deploy from it. No media is persisted in the Worker.

```powershell
npx.cmd wrangler login
npx.cmd wrangler secret put TRANSFER_TOKEN_SECRET --config cloudflare-worker/wrangler.toml
npx.cmd wrangler secret put GATEWAY_INTERNAL_SECRET --config cloudflare-worker/wrangler.toml
npm.cmd run worker:deploy
```

Set these to the same values as Vercel. `APP_URL` and exact `ALLOWED_ORIGIN` are in `cloudflare-worker/wrangler.toml`. The native `RATE_LIMITER` binding is required and fails closed if missing. The Worker has no Drive owner credentials; it obtains a token only over a secret-authenticated call to Next's internal gateway endpoint.

Add `saikrishna.website` to Cloudflare DNS if necessary, then uncomment the custom-domain route for `upload.saikrishna.website` in wrangler.toml and deploy again. Cloudflare provisions the Worker custom hostname and HTTPS certificate. Do not point the upload hostname to Vercel. Use `CLOUDFLARE_WORKER_URL=https://upload.saikrishna.website`.

Keep Worker observability and request URL logging disabled: media URLs contain short-lived transfer tokens for native image/video elements. Do not enable third-party analytics on transfer routes. Keep `APP_URL` pointed at the fixed production app; arbitrary upstream forwarding is not supported. If Vercel deployment protection is enabled, explicitly permit this internal endpoint using a configured provider bypass; do not disable endpoint authentication.

If transfers return 403, inspect the response's `X-SaiCloud-Error` header. `TRANSFER_TOKEN_INVALID` means the token is invalid or its signature does not match: ensure `TRANSFER_TOKEN_SECRET` is exactly the same in Vercel Production and the Worker, with no extra quotes or whitespace, then redeploy Vercel and retry to obtain a fresh token. `TRANSFER_TOKEN_EXPIRED` requires a fresh token/retry. A `GATEWAY_AUTH_FETCH_FAILED_*` or `GATEWAY_AUTH_RESPONSE_FAILED_*` 502 identifies Worker-to-Vercel failure; `GATEWAY_AUTH_REDIRECT` means APP_URL did not resolve directly to the authorization endpoint. `GOOGLE_TRANSFER_FETCH_FAILED_*` or `GOOGLE_TRANSFER_RESPONSE_FAILED_*` identifies provider-side failure. Never paste transfer tokens or secret values into logs or support messages.

The Worker uses manual redirect handling and rejects authorization redirects without forwarding credentials. The configured compatibility date does not enable Cloudflare's newer `redirect: "error"` mode; see the [Cloudflare compatibility announcement](https://developers.cloudflare.com/changelog/post/2026-11-28-fetch-redirect-error/). Drive's resumable 308 responses are converted to browser-safe **202** responses while preserving the confirmed `Range` header. Browser fetch would hide a manual 308 redirect response. Deploy the matching frontend and Worker versions together; completed uploads still return 200.

Architecture: the browser requests a metadata-only upload session; Next initializes Drive resumable upload and encrypts the session URL in MongoDB. Browser sends sequential 32 MiB aligned chunks through the Worker, with at most three files in parallel. The gateway handles Drive 308 responses, confirmed ranges and streaming fixed-length request bodies. Client queries confirmed offsets before retries and after resume. Direct Drive uploads are deliberately not enabled because a resumable session URL is itself a write capability; this implementation uses the secure gateway path consistently. No multi-GB request traverses Vercel. See [Drive resumable uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads).

The [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) include finite requests, CPU, memory and request-body limits. The default 32 MiB chunks are below the documented Free-domain 100 MB body limit, but the application does not guarantee 20 GB success across all devices/provider policies. Drive storage/daily upload limits, account policies, mobile suspension and network conditions still apply. Usage beyond free allowances may pause service; this app does not auto-upgrade accounts.

## Vercel deployment

```powershell
npx.cmd vercel login
npx.cmd vercel link
npx.cmd vercel env add MONGODB_URI production
# Repeat for every populated variable in .env.example.
npx.cmd vercel --prod
```

Use the Next.js framework preset, Node 22, and the checked-in `vercel.json`. It installs local model weights before the build. Set every environment value in `.env.example`; secret values must be entered through the dashboard or interactive CLI, never committed. `APP_URL` and `NEXTAUTH_URL` must both be `https://cloud.saikrishna.website`. Do not expose secrets through build configuration or public environment variables.

In Project → Settings → Domains, add `cloud.saikrishna.website`. Create the CNAME record **exactly as supplied by Vercel** for that project. If your DNS is on Cloudflare, use DNS-only for the Vercel app hostname during validation. Wait for domain verification and a valid HTTPS certificate. Confirm the Google OAuth callback matches the production hostname exactly; preview deployments need separate explicit configuration and should not share production OAuth blindly.

Set `CLOUDFLARE_WORKER_URL` to your actual HTTPS Worker address, including a `workers.dev` address if no custom domain is configured. The build permits that exact origin in CSP `connect-src`, `img-src` and `media-src`; it does not allow all Workers hosts. Environment changes require a new Vercel build/deployment and a page reload to receive updated headers. Vercel functions handle JSON metadata, a bounded <=400 KB JPEG thumbnail, token refresh and a 32-byte Drive validation range; originals and archive bytes use the Worker. [Vercel Hobby](https://vercel.com/docs/plans/hobby) has finite resource quotas and usage terms. The ₹0 target depends on eligible use remaining within all provider free allowances and your existing Drive subscription; no cost guarantee is made.

## Checks

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run models:install
npm.cmd run build
npx.cmd wrangler deploy --dry-run --config cloudflare-worker/wrangler.toml
npm.cmd audit --omit=dev
# With a local production server running:
node scripts/smoke.mjs
```

The database tests start a disposable local replica set, not your configured Atlas database. The test harness may download MongoDB from its official distribution on first use. To use a preinstalled binary, set `MONGOMS_SYSTEM_BINARY` to its absolute path; tests request version 7.0.24. Unit gateway tests use explicit provider-response fixtures and do not claim a live Drive connection.

## Production smoke test — required before inviting a group

1. Confirm `/api/health` returns configured=true. This checks configuration presence, not provider connectivity. Visit Owner sign-in, create a trip, and verify its private Drive folders.
2. Create one Contributor group link and open it with two different Google accounts. Both should join once, appear in Members with their verified emails, and retain access on later sign-ins. Repeat a join and verify no duplicate membership or role escalation. Revoke/expire the link and confirm it cannot enroll another account. Test optional email-bound links with matching and mismatched accounts. A new account without an active invitation must be denied. Verify Viewer cannot upload or mutate albums and Contributor cannot invite or open admin metadata.
3. Upload a JPEG and an MP4 from each contributor. Confirm originals in Drive, file size and MD5 in API completion, thumbnails for browser-decodable images, gallery rendering and downloads. Verify original byte equality independently.
4. Upload a large file, pause between chunks, resume, disconnect/reconnect, and reload the tab. Reselect the same file when requested; verify checksum matching and confirmed-offset resume. Inspect network traffic: large PUTs go only to the Worker, never `/api`. Test one representative >4 GB file and then a 20 GB file if your account/device limits permit. Duplicate uploads should warn; cancel frees reservations.
5. Verify video seeking yields HTTP 206 and matching Content-Range. Save an individual original; save a multi-file ZIP on a browser with `showSaveFilePicker`. Cancel it. On an unsupported browser use individual downloads; there is no in-memory multi-GB ZIP fallback.
6. Open any signed-in page with eligible photos pending. The top bar should show automatic people processing; opening `/admin/ai` or clicking Start is not required. Upload grouping defaults on for new memberships and can be changed in Settings. Use two devices; each should lease a separate job. Pause from the top bar and verify the current job is released without consuming a retry. Close one device and verify lease recovery after two minutes. Confirm people albums, corrections and results persist across devices.
7. Withdraw source consent while a job is active: completion must fail and no new face data should appear. Delete all trip biometrics as a trip admin and verify processing cannot repopulate them without renewed consent. Try selfie search only with your own consenting selfie; verify the image itself is not uploaded.
8. From a separate account with no trip membership, attempt the trip, media access-token, people and upload endpoints using known IDs. All must deny access. Remove a member, restrict a user and invalidate all sessions; verify denial. Modify/expire transfer tokens, attempt a bad CORS origin, unaligned ranges and arbitrary upstream URLs: all must fail.
9. Archive/reopen the trip, soft-delete/restore a file, change trip quota and disable uploads. Gallery listing must never fetch originals. Check provider dashboards for secrets/token URLs in logs and for resource usage.
10. Inspect the `.next/static` bundle for real secret values before deploying with secrets. Configuration *names* in documentation are not secrets. Never put test or production secrets in source to perform this check.

Run “Release expired reservations” under Administration after abandoned sessions expire (six days). The action handles 50 records per invocation; repeat if requested. It releases metadata reservations only. Orphan Drive uploads and thumbnail replacement cleanup require owner inspection; the app does not permanently delete originals or auto-empty trash.

## Feature and operational notes

Bulk selection handles each file independently. Exact duplicates are marked **Skipped** and do not stop subsequent files or inflate upload byte totals. Files already queued are also skipped rather than starting another transfer. Paused/interrupted files can be reselected to resume. Other admission errors remain visible as failed rows with retry controls; finished and skipped rows clear automatically after the batch drains, including old completed history on reload. Failed and interrupted rows remain for retry. Upload controls use automatic grouping by default while respecting saved Settings opt-outs. GPS metadata is not extracted; original files remain unchanged.

The gallery uses cursor pagination and TanStack row virtualization, JPEG thumbnails, list/grid view, multi-select, favourites, filters and a full-screen keyboard/swipe/zoom viewer. Thumbnail generation is best-effort for browser-supported images <=64 MiB. HEIC, RAW and video posters may remain original-only placeholders. ZIP exports stream sequential originals directly to a disk-backed WritableStream; album enumeration is paginated. Browser-native individual downloads may resume if the browser supports Range and you obtain a fresh access URL.

Face processing runs automatically in an OffscreenCanvas Web Worker while a member browses signed-in pages. The root provider persists across page navigation, polls with an idle backoff and wakes when an upload completes. A Web Lock limits a browser to one processing tab where supported; MongoDB leases coordinate separate devices. Account Settings can disable automatic processing, and the top bar pauses the current browser. Offline, data-saving and reported low-battery conditions suspend acquisition. Existing source opt-outs remain respected; device participation is separate from consent to group one's own contributions. Only signed-in trip members can acquire jobs, including Viewers whose photo edits remain restricted. Nothing runs after all app tabs close; another authorised device can reclaim expired jobs.

People cards show a face crop from the person's first available private thumbnail. If crop dimensions are unavailable, the source photo is shown; missing thumbnails use initials. Deleted samples fall back to another available photo. Face embeddings are never returned to the cards. Existing photo dimensions are enriched from Drive metadata when available, and new thumbnails save their source dimensions. No full-resolution gallery download is needed for these avatars.

The model assets are same-origin and cached by HTTP. WebGPU/WASM switching, browsers without OffscreenCanvas, robust offline caching, masonry packing, thermal policies, preview transcoding, user-specific storage quotas and richer reporting remain unfinished. Face corrections currently show detection IDs/confidences rather than cropped faces. Person listing is capped at 500, central matching at 1,000 people/trip, per-person enumeration at 10,000 detections, favourite enumeration at 10,000, and correction listing at 200. These MVP safety bounds are not a scalability claim.

See [security model](docs/SECURITY.md) and [model licenses and limitations](docs/MODELS.md). Model outputs from authorised browsers are untrusted, face matching is approximate, and a group must have participants' permission. Semantic search, OCR, perceptual duplicates, quality scoring, maps and memories are future extension points only.

For legacy Contributors whose grouping remained disabled from the old invitation default, run `npx tsx scripts/repair-grouping-defaults.ts` once with the target database environment. It reports counts, queues existing photos, and preserves recorded Settings opt-outs and trips with biometric deletion audits. It is safe to repeat; browser scanning still requires an open supported app tab.

Uploads accept up to 100 selected files per batch. When request limits are reached, the queue displays a waiting status and automatically retries after Retry-After; keep the tab open. Vercel logs label these events API rate limit exceeded, and Cloudflare logs label native throttles Transfer rate limit exceeded. Existing limits remain enforced.

The upload queue now survives navigation between signed-in pages. Hashing and transfers run in a shared worker with three concurrent transfers, and a global View uploads link returns to the queue. Minimized desktop windows can continue while the browser permits execution. Mobile systems may suspend the browser; return to the app to resume. Keep the browser open: closing or reloading still requires choosing the same files again, after which transfers resume from the confirmed server offset.
