# Hiking Trails

A personal hiking review PWA: city-grouped reviews, quarter-star ratings out of five, descriptions, search, list/map views, Apple Maps directions, and encrypted phone-to-phone backups. No analytics or remote review database.

**Open the app:** https://hiking-trails.savorymug256.chatgpt.site

## Install

On iPhone, open in Safari, then Share → Add to Home Screen → Add. On Mac, Safari → File → Add to Dock. Add reviews in the app; the journal starts empty. Online maps use OpenStreetMap, and directions open Apple Maps. Add trailhead coordinates to show a review on the map; a search button can find candidates after you enter a name/city.

The app shell and saved reviews work offline after the first successful load. Map tiles, coordinate search, directions, and GitHub deliveries need a connection. All reviews live in IndexedDB for this app's origin on each device. Clearing website data may erase them. The app requests persistent storage when you press its Settings button, but browsers decide whether to grant it. There is no cloud copy of your decrypted journal.

## Transfer phones

1. Settings → enter a backup password (8+ characters) → Export backup. Save the file and password securely.
2. Open **the same app URL** on the new phone. Settings → enter that password → Import backup.
3. Restore merges trail IDs, replacing matching IDs, and restores the old delivery key and receipts. Disconnect GitHub on the old phone; reconnect it on the new phone. An old backup does not contain entries added since it was exported.

Backups use AES-256-GCM with a PBKDF2-SHA256 key (310,000 iterations, random 16-byte salt). Backups contain the journal, delivery private key, and import receipts, but **never the GitHub token**. Keep the backup password; there is no password recovery. Local IndexedDB uses the browser/device's protections; the app is not a password vault and does not add a separate app lock.

## Direct import links

An assistant can send an app link with a `#import=` fragment containing a base64url-encoded `{version:1,trails:[...]}` payload. Opening it removes the fragment from browser history and asks you to confirm the named reviews before the service worker saves them locally. A durable receipt prevents repeat imports. No review payload is sent to the host or committed to GitHub. The original link remains in whichever chat or message contains it; treat it as private. Links support up to 100 reviews and 100,000 encoded characters. This option needs no GitHub pairing.

## One-time entry-hook setup on your phone

1. Create a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) limited to this repository, with **Contents: Read and write**. Enter it directly in the app's Settings → GitHub delivery inbox.
2. Tap **Connect this device**. The app generates the receiving key locally, publishes only `delivery-key.json` to GitHub, verifies write access, and saves the token locally. If another device is already paired, you must confirm before replacing its public key. Never upload a backup or private key. Token expiry/revocation requires reconnection.
3. Ask your assistant to add hiking reviews using `ENTRY_HOOK.md`. It can read the public key, encrypt a batch, and create an `inbox/<unique-id>.json` file using the GitHub connector. The phone's service worker imports the batch, commits the local journal and receipt in one IndexedDB transaction, and then deletes the active GitHub file using its exact SHA.

**Important limits:** iOS does not guarantee background synchronization. Deliveries check when the app opens, becomes visible, reconnects, or you tap Check deliveries; supported browsers can also retry via Background Sync. A service worker cannot receive arbitrary inbound HTTP requests from chat. Until you connect the device with its repository token, remote delivery is unpaired, not silently active. Encrypted delivery files may also be imported manually without a GitHub token.

GitHub stores the source code, the public key, and **temporary encrypted delivery envelopes**, not plaintext reviews. File deletion removes the active inbox entry, **not Git history, cached copies, or forks**. Full erasure from GitHub cannot be guaranteed by deleting a file. If you require no GitHub delivery data even temporarily, use local entry/manual encrypted delivery import instead. After receipt, the device holds the decrypted trail entries. Anyone who later obtains both a delivery private key and historical envelopes could decrypt them.

The importer processes up to 100 envelopes per check, at most 500 trails each, and does not overwrite the source app for entry deliveries. A durable receipt stops already imported envelopes from resurrecting edited/deleted reviews when cleanup fails. Cleanup is retried on later checks. Files are deleted only following a successful local transaction. A malformed or wrong-key envelope remains in the inbox, with an error in the app.

Use one receiving phone at a time. Remote-delivery duplicate IDs intentionally replace those trail IDs; use a new ID for each new review, reuse an ID only for an intentional update. Your assistant should never invent your personal rating.

## Develop / host

Buildless HTML/CSS/JS. Serve `dist/` over HTTPS (or localhost for development). No package install/build step is needed in production. Manifest, icons, and service worker are relative, so GitHub Pages subpaths are supported. When changing the shell, bump `CACHE` in `dist/sw.js` so installed phones get fresh assets. Use a stable origin: storage does not transfer between different domains.

This repository is the GitHub source mirror; the app is hosted privately at the URL above. A GitHub Pages Actions workflow is included for optional self-hosting. It runs only with manual `workflow_dispatch`; it requires you to enable Pages with GitHub Actions in repo Settings first. It publishes app code only, never `inbox/` or `delivery-key.json`.

Run logic tests with Node 20+ and `fake-indexeddb` available: `FAKE_INDEXEDDB_PATH=/absolute/path/to/fake-indexeddb/build/esm/index.js node --test tests/core.test.mjs`. Tests cover local writes, encrypted deliveries, duplicate receipts, retry after deletion failure, backup/restore, tampering, and failed-save cleanup safety. Browser/device installation QA must also be performed on the intended phone.

## References checked

- [MDN: Background Synchronization API](https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API) — limited browser availability and service-worker retries.
- [MDN: StorageManager.persist](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist) — persistence is a request, not a guarantee.
- [GitHub: Removing sensitive data](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) — file deletion is not history erasure.

Verified against these three primary references on October 17, 2026. Map attribution: © OpenStreetMap contributors. No third-party JavaScript or fonts are loaded.

## Want to go

Use the Status selector to save a future hike as **Want to go**, without a rating. Filter All trails, Want to go, or Visited in list and map views. Existing entries remain Visited with their original ratings. Edit the same entry after a visit and select Visited, then add your own rating. Status is retained in encrypted backups and deliveries. Wishlist deliveries use payload version 2 so an older app safely retains them until updated; envelope encryption remains version 1.

## Automatic shell updates

Version 4 checks for updates on opening, returning online/visible, and every 30 minutes while open. Settings → Check for app updates provides a manual check and version. New workers activate after all open forms close, then reload once. Offline failures leave cached code and IndexedDB intact. Routine same-origin upgrades never require export/import. An origin/domain change is different: browser security isolates the local journal; use encrypted backup/restore once if the hosting origin changes. The GitHub inbox delivers encrypted records, not executable app updates.

## Auto Backup

Open **Auto Backup** in settings or notebook tools and choose a writable external folder on a supported browser. It keeps up to two distinct saved versions of saved trails only; GitHub tokens, delivery keys and inbox receipts are excluded. The existing encrypted backup still supports transferring the delivery identity. Restore only after reviewing the confirmation. Existing manual backup options are unchanged.

Automatic backup files are written only to the selected folder; the web app stores the folder permission, not copies. iPhone Safari and Home Screen web apps cannot write automatically to a chosen Files folder. Use the regular manual export and **Save to Files** instead. Keep your exported files private.

### Startup regressions

With `jsdom` and `fake-indexeddb` available, run `node --test tests/startup-dom.test.mjs` to exercise the maintained HTML/app entry point with isolated synthetic storage and a failed first service worker installation. If dependencies are installed elsewhere, set `JSDOM_PATH` to `jsdom/lib/api.js` and `FAKE_INDEXEDDB_PATH` as above. These DOM tests cover confirmed/cancelled imports, receipt replay protection, manual entry after an invalid link, initial delivery fallback, and genuine storage failures. They do not substitute for installation/offline checks in a real browser or on the intended phone.

With Playwright and its Chromium browser available, run `node --test tests/startup.test.mjs` for the real HTML entry point at a 390 × 844 viewport, the same startup fixtures, and a real service-worker offline reload. `PLAYWRIGHT_PATH` may point to Playwright's `index.mjs`; `CHROMIUM_PATH` may point to an existing compatible Chromium executable. All fixtures use a fresh browser context and synthetic reviews; external requests are blocked.

Auto Backup verifies the SHA-256 checksum of the stored payload before restoring a selected automatic-backup file or reading an existing folder slot. A missing, incomplete or mismatched checksum leaves saved data unchanged. Selecting a valid automatic-backup file does not require reconnecting its old folder. The encrypted manual backup format and its supported legacy imports are unchanged. Run `node --test tests/auto-backup.test.mjs` with the same jsdom/fake-indexeddb paths for defensive compatibility checks of selected-file restores and an in-memory external-folder writer.

Import links also work when this journal is already open in the same tab. Each valid batch still asks for confirmation and retains receipt deduplication; opening a link does not reset an open editor's draft. In map view, an unrated Want to go trail uses a star pin with an explicit Want to go accessible label. The editor and settings dialogs are named by their visible headings.

Run `node --test tests/workflows.test.mjs` with the Playwright/Chromium paths above for local map/filter/directions, stubbed geocoding/tiles, keyboard/dialog, draft-retention, and same-document import checks. These fixtures do not contact the live map provider or inbox.

### Restore compatibility

| Restore route | Trail behavior | Delivery identity and receipts | GitHub connection |
| --- | --- | --- | --- |
| Encrypted manual backup, envelope v1 with legacy payload v1 or current payload v2 | Merge by ID; matching trails are replaced and unrelated local trails remain | Restores the backed-up delivery keys and merges receipts | Token is never exported; a successful UI restore disconnects the local GitHub connection so you can reconnect deliberately |
| Current Auto Backup file, format v1 with its stored SHA-256 checksum | Replace the saved trail collection after verification and confirmation | Existing delivery keys, receipts and other settings stay unchanged | Existing connection stays unchanged |

A selected valid Auto Backup file does not require its old folder to be connected. Automatic writes still go only to an explicitly selected external folder. Link imports wait for the first successful local journal read and can proceed before service-worker registration finishes; a failed batch can be retried by reopening its link without discarding the next queued batch.

Run `node --test tests/startup-order.test.mjs` with the same browser paths for local delayed-startup, pending-worker, import ordering and retry fixtures. Cross-document visibility and modal focus probes are included in the normal workflow tests; headless focus behavior is not physical-device or screen-reader certification.

The initial connected-inbox check starts after local journal readiness without waiting for service-worker registration. It uses the same local ingestion and receipt checks when no active worker is available. Waiting app updates defer activation until open forms, link imports and delivery checks finish. A failed inbox cleanup can retry without recreating a locally edited or deleted review whose receipt is already saved.

A confirmed manual Auto Backup restore keeps its success message visible if refreshing the selected automatic-backup folder subsequently fails. The folder warning remains visible separately from the completed restore outcome; that warning does not undo the restored journal.

Run `node --test tests/inbox-startup.test.mjs` with the browser paths above for intercepted synthetic connected-inbox checks, save-before-cleanup, deduplication/retry, draft preservation and deferred update activation. Its bounded poll explicitly awaits each browser evaluation, including asynchronous database predicates.

Inbox requests use a 30-second abort timer covering both the request and JSON response reading. A timeout leaves the saved receipt rules intact and allows Check deliveries to retry. Browser timers can pause or run late in background/suspended pages; this is not an iOS background-delivery guarantee. A completed backup restore is reported as completed even if refreshing its view fails afterward; reload the app to show the committed records. An aborted native restore reports a retryable error without changing its stores.

For the optional prior-shell release check, prepare a separate archive of the prior reviewed source and point `PRIOR_DIST_PATH` at its `dist/` directory, then run `node --test tests/release-readiness.test.mjs` with the browser paths above. Without that snapshot, the upgrade case is explicitly skipped. It checks a real local worker upgrade with populated synthetic journal/identity/receipts/settings and includes 320/390-pixel keyboard/offline cases; it does not certify physical iPhone or production behavior.

Pairing uses a separate 30-second deadline for each GitHub request, including reading an existing public-key response. If pairing times out, the saved connection is unchanged and the form can retry with the same receiving identity. A timed-out upload may already have reached GitHub; retry checks the existing public key and SHA before publishing again. Browser suspension can delay timers. Run `node --test tests/pairing.test.mjs` with the same browser paths for local intercepted pairing timeout/retry and replacement-confirmation fixtures.

A multi-file delivery check can outlast the page's wait window while its worker continues. The app does not cancel that durable work when the wait expires. Late completion keeps individual file errors visible for retry; saved receipts still prevent cleanup retries from recreating locally deleted reviews. Run `node --test tests/aggregate-inbox.test.mjs` for the local controlled worker-transport/real-core batch fixture.

If a manual Save or Delete succeeds but refreshing the journal view fails, the main status keeps the saved/deleted outcome and asks you to reload. The committed action is not undone. A failure before the transaction commits keeps the editor open for correction or retry. Run `node --test tests/manual-outcomes.test.mjs` for local postcommit read/render failure checks.

If a late worker delivery result arrives after the page stops waiting and refreshing the view fails, the main status retains the completed result and retry details with a reload instruction. Existing committed trails/receipts and an open manual draft are unchanged. Run `node --test tests/late-worker-outcomes.test.mjs` for controlled local post-ingestion read/render failures.
