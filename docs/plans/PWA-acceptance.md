# Installed PWA acceptance

**PASS — acceptance completed on 2026-12-11.** The tester confirmed that all manual checklist items passed on Windows PC, Android Chrome and iOS Safari. The three screenshots supplied with the sign-off show the station finder on each platform.

| Platform | Manual result | Screenshot evidence |
| --- | --- | --- |
| Windows PC | PASS | The desktop app window shows the “Gỡ cài đặt” control, the map and four station results. [Windows screenshot](evidence-pwa/windows-2026-12-11.png) |
| Android Chrome | PASS | The mobile layout shows the map above the FAM_A search form while stations are loading. [Android screenshot](evidence-pwa/android-2026-12-11.png) |
| iOS Safari | PASS | The station finder shows the iOS status bar, FAM_A filter and four station markers. [iOS screenshot](evidence-pwa/ios-2026-12-11.png) |

Use the production build over HTTPS with the demo backend reachable from each device. Loopback also works for a desktop preview. Use a clean browser profile or remove only the previous Vinergy installation and site data before the first install. Record the deployed Git SHA and whether the build includes local changes.

## Automated checks

From `frontend/`, run `npm run test:pwa` for the Vite build and preview. Run `npm test -- pwa.spec.js` with the backend virtual environment active for the development-server checks. Set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome. The production test clears the browser HTTP cache before disconnecting. The worker caches the shell, manifest, icons and generated JS/CSS; activation deletes older Vinergy shell caches. API requests, writes, external origins and map proxy requests bypass its fetch handler. Station and order clients also request live data with `cache: 'no-store'`.

Inventory, chat draft and order recovery tests live in the station, chat, reservation and order Playwright suites. They exercise changes made while disconnected through controlled test data. Actual installation, OS launch surfaces and device network switching require the following checks.

### Windows production test run — 2026-12-11

The tester ran `npm run test:pwa` from `D:\Vinergy\frontend` after installing Playwright Chromium. The production build completed with a chunk-size warning. Playwright reported **3 passed (13.2s)** using one worker.

| Production check | Result | Duration |
| --- | --- | --- |
| Reopen the app offline after its first online visit | PASS | 476 ms |
| Remove obsolete Vinergy shell caches on activation and preserve unrelated caches | PASS | 3.0 s |
| Check installability in a regular Chrome profile | PASS | 551 ms |

## Install on each platform

| Platform | Steps | Expected evidence |
| --- | --- | --- |
| Windows desktop, Chrome or Edge | Open the HTTPS app, install from the address bar or browser menu, close all app windows and launch Vinergy from Start. | Install surface, correct icon and app window opening at the station finder. |
| Android, Chrome | Open Vinergy, use Install app or Add to Home screen, accept installation, close Chrome and launch the installed icon. | Launcher icon with legible maskable artwork and standalone app window. Record whether the browser offered installation or a shortcut. |
| iPhone or iPad, Safari | Open Vinergy in Safari, choose Share → Add to Home Screen, enable Open as Web App where offered, then launch from the Home Screen. | Correct touch icon, name and standalone launch. |

## Run on all three installations

1. Online, select a demo session, search for a station and open a test order. Record its ID, status and the station's family and stock. Confirm the first online visit finishes before disconnecting.
2. Disconnect the device. Verify the offline banner, absence of current stock and order status, and inability to submit a new reservation. Fully close the installed app, then reopen it offline. Verify the shell and navigation open. Check stations, chat and orders for stale quantities, approvals or success messages.
3. While the device is offline, use another online session authorized for the same demo user to cancel the test order. Record the new status and authoritative stock.
4. Reconnect the installed app. Verify the offline warning clears, repeat the same search and open the same order. Compare stock and status to the backend. Verify reconnection did not create another reservation.
5. For a release update, deploy a distinguishable second build to the same origin, visit online, close all Vinergy tabs/windows and reopen. Verify the new build online and after another offline relaunch. In desktop DevTools verify the worker controls the page and only the current Vinergy shell cache remains. Record both build identifiers.



