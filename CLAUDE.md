# CLAUDE.md – WeatherDashboard (Tom A. Østrem)

Repo `tomandreas/WeatherDashboard` → Vercel `wxdashboard.vercel.app` (local clone `C:\Users\tom_o\Documents\Repos\WeatherDashboard`). One page with three apps: **TAF Timeline**, **LOOME Night Ops**, **Vessels** (AIS map). Read this file first in every session; it wins over the general rules (`CentralMemories\GENERAL_RULES.md`, cross-app status in `CentralMemories\STATUS.md`; on Tom's PCs also loaded through the `Repos\CLAUDE.md` stub) if they conflict. Cloud sessions (claude.ai/code) have no Repos folder: attach the GitHub repo `tomandreas/CentralMemory` and read those files from it.

The ForeFlight AIS layer itself (Cloudflare Worker `worker.js`, ForeFlight pack, symbology, Fixed Offshore Installations source data) is **not in this repo**; its notes are in `C:\Users\tom_o\Documents\Repos\CentralMemories\SHARED_TECHNICAL_KNOWLEDGE.md` (ST-07; full original in `CentralMemories\archive\ChatGPT-claude__CLAUDE.md`); the source is in its own private repo `Repos\foreflight-ais` (`tomandreas/foreflight-ais`). This repo's dashboard depends on the Worker's endpoints (listed below).

## Working rules (from Tom — always follow)
1. **Never build until Tom says "build"** (or "bygg"); this includes bug fixes (diagnose, propose, wait). Collect requests in the to-do list meanwhile.
2. **"Build" = everything on the to-do list.** Start every build summary with the list of what is included.
3. **For every change, evaluate unintended consequences** and state them (before build when discussing, and in the build summary).
4. Ask before building when a design choice is open; give a recommendation.
5. File names never change. Version history follows the **Versioning convention** below.
6. **Language: always answer in English, even when Tom writes Norwegian.** Short answers: result or to-do list first, then unintended consequences.
7. Layer use is **by agreement with Tom A. Østrem only**; no price anywhere in docs.
8. Test every build (see Testing) at phone, iPad portrait/landscape and PC, light + dark theme.
9. **Where files go.** Write build files straight into this clone (`Documents\Repos\WeatherDashboard`). If this session can push, Claude commits and pushes (never secrets); otherwise Tom does. Deploys: Vercel deploys the dashboard on push; `taf-alerts` is deployed with `npx wrangler deploy` (Claude Code on Tom's PC may run it as part of a build; cloud sessions cannot reach api.cloudflare.com, so then it is Tom's step); `foreflight-ais` is always pasted by Tom in the Cloudflare dashboard. Never write scratch files into his folders; never overwrite a file Tom may have edited since you read it (check, re-read if changed). Claude memories go only in `CentralMemories` (`ChatGPT\claude` is frozen), never in an app repo.
10. **Workflow:** before changing anything list every file you need and read them in one pass; then make all edits; then run the tests once (again only after fixing a failure).
11. **At the end of each build update this file** (versions, to-do list, decisions) and bump `page-version`, the header version, the title tooltip, `versions.json` and the archive copy.
12. **Commands for Tom:** every PowerShell block starts with `cd C:\Users\tom_o\Documents\Repos\WeatherDashboard`; one command per line; no `&&`; say explicitly what to copy, test, deploy, commit and push, and whether any SQL or migration is needed (none for this repo so far).
13. **Two repos, one session each.** The Worker and ForeFlight pack are in `Repos\foreflight-ais` (own `CLAUDE.md`). If a change touches the Worker or its endpoints, say so and stop: Tom runs a separate session in `foreflight-ais`, and the Worker is deployed before the dashboard.

## Pushing a build (Tom)
Files are already in the clone, so after a build:
```
cd C:\Users\tom_o\Documents\Repos\WeatherDashboard
git pull
git add -A
git commit -m "Dashboard v1.NN"
git push
```
Vercel deploys automatically. If the Worker changed, deploy it first (see Deploy order).

## Components and where they live
| Component | Location | Current version |
|---|---|---|
| Cloudflare Worker (AIS → KML/JSON) | `worker.js` → Cloudflare Workers, `foreflight-ais.tom-ostrem-airlift-github.workers.dev` (Workers Paid) | **1.10** |
| ForeFlight content pack | `AIS_Foreflight_Layer.zip` (manifest, `layers/*.kmz`, `navdata/Read me - AIS layer.pdf`) | **1.6** |
| WeatherDashboard | GitHub repo `WeatherDashboard` → Vercel `wxdashboard.vercel.app` (`index.html`, `versions.json`, `versions/index.vNN.html`) | **1.29** (TAF Timeline v1.31, LOOME Night Ops v1.9, Vessels v1.19) |
| Vessel photo upload API | `api/vessel-photo.js` (Vercel function) | v1.2 (uploads go to the approval queue) + `setMmsi` action (immediate) |
| Admin tool | `admin.html` + `api/vessel-admin.js` (Vercel) | 1.1 (Pending tab: approve/reject, notification). `admin.html` is logged in `versions.json` from 1.1 (`versions/admin.vNN.html`) |
| Photo approval queue | Private GitHub repo `tomandreas/ais-photos-pending` (created by Tom 2026-12-06): `pending/<id>.jpg` + `pending/<id>.json`, default branch. Only the two Vercel functions read/write it | — |
| TAF bell Worker | `CentralMemories\workers\taf-alerts\` (`worker.js`, `wrangler.toml`, `make-vapid.mjs`, `test.mjs`, `README.md`) → Cloudflare Worker `taf-alerts.tom-ostrem-airlift-github.workers.dev` (KV `ALERTS`, cron every 2 min). Deployed with `npx wrangler deploy` from that folder | **1.0** (built and deployed 2026-11-17) |
| Service worker | `sw.js` | Network-first offline cache of the page, `minima.js`, manifest and icons; never caches `api/`. Since 1.23 also `push` and `notificationclick` handlers for the TAF bell |
| PWA manifest | `manifest.json` | Installable app (name "WeatherDashboard", standalone, dark theme colour) |
| Approach minima data | `minima.js` | Generated from the minima workbook (ILS/LPV/LNAV-VNAV/LOC/LNAV/VOR, MSA, RVR by DH and approach lights). Now AIRAC 2026-11-26 (AMDT 06/2026) with AIP AIRAC SUP 52/2026 applied by hand in 1.26 (entries with `n:"AIP SUP 52/2026"`, list in top-level `sup`); the workbook does not have these changes yet (Tom). Replace the file for each AIRAC update. Same file in WxWindow |
| TAF/METAR proxy | `api/wx.js` | Vercel function proxying raw TAF/METAR (aviationweather.gov and MET Norway); needs Vercel env var `MET_USER_AGENT` |
| Photo repo | GitHub `tomandreas/ais-photos` → `https://tomandreas.github.io/ais-photos/` (`photos.json`, `vessels.json`, `MMSI-n.jpg`) | — |
| LOOME Night Ops stand-alone | GitHub repo `tomandreas/LOOME` (`index.html`, `sw.js`, `manifest.json`, `versions.json`, icons; same LOOME code as the dashboard pane, own page) | **1.9** |
| LOOME Night Ops in the AW169 calculator (Norway edition) | `sun-moon.html` in GitHub repo `tomandreas/Airlift-AW169Calculator` (public; Claude can read it, only Tom can push). Norway-only gazetteer, `← Tools` back link, own icons, map limited to Norway, no service worker | **1.9** (updated 2026-11-06) |
| Legend PDF generator | `tools/pdf/build_legend_pdf.py` (ReportLab, icons in `tools/pack/icons/`) — **not in this repo** (no `tools/` folder here; kept with Tom) | PDF v1.6 |

## Tom's GitHub repositories

The full list of Tom's repositories (public and private, with status and local clone; 15 on GitHub after two were deleted on 2026-11-17) is kept in `CentralMemories\PROJECT_REGISTRY.md`; cross-app status in `CentralMemories\STATUS.md`. Repos this dashboard depends on: `LOOME`, `WxWindow`, `Airlift-AW169Calculator`, `ais-photos` (GitHub Pages). Not all repos are public.

Local clones: `C:\Users\tom_o\Documents\Repos\<repo>` (git installed, global name/email set; clone of ais-photos intentionally not made). Before copying files in and pushing, always `git pull` first — the calculator repo has a nightly bot (02:15 UTC, `data/ops_hours.json`) that commits on its own; `ais-photos` receives uploads directly.

Not in any of these repos: Worker `worker.js` and the ForeFlight pack. Their source is in the private repo `github.com/tomandreas/foreflight-ais` (local clone `C:\Users\tom_o\Documents\Repos\foreflight-ais`) since 2026-11-24. Claude memories and shared knowledge live in `CentralMemories` (`ChatGPT\claude\` is frozen).

## Versioning convention (same in every repo — Tom decided 2026-11-06)
- Each repo has a `versions.json` in its root (multi-file format: `files → "<page>.html" → {current, versions:[{v, label, file, archived, note, bytes, sha}]}`; `v` is the sequential log number used in the archive name, `label` is the human version such as 1.21; an entry whose archive copy does not exist anywhere carries `"missing": true`; an optional top-level `_note` explains the log) and a **`versions/`** folder with the archive copies, named `<page>.v<NN>.html` (e.g. `versions/index.v21.html`, `versions/ferry.v6.html`). Nothing reads these files at runtime; they are our change log and rollback copies.
- The live file always keeps its normal name (`index.html`, `sun-moon.html`, …). The repo root holds only live files, `versions.json` and the `versions/` folder.
- **Every delivery** into this clone `Repos\<repo>\` contains: the new live file (overwriting the previous one), its own copy as `versions/<page>.v<NN>.html`, the previous live file archived as `versions/<page>.v<NN-1>.html` if it is not already there (for a repo's first delivery take it from the repo itself), and the updated `versions.json`. Committed and pushed per rule 9 (Claude when the session can push, otherwise Tom).
- Moves and deletions are done with `git mv` / `git rm`: Claude runs them when the session can push, otherwise they are given to Tom as commands.

### Secrets (names only — values are with Tom)
- Cloudflare Worker: `BW_CLIENT_ID`, `BW_CLIENT_SECRET` (BarentsWatch client `tom.ostrem@airlift.no:foreflight-ais`, scope `ais`), optional `RIG_MMSI`, `ROT_MIN` (default 5 °/min), `HIDE_MMSI`, `PHOTOS_URL`, `DASHBOARD_ORIGINS` (default `https://wxdashboard.vercel.app`).
- Cloudflare Worker `taf-alerts`: secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (made by `make-vapid.mjs`, piped straight into `wrangler secret put`, never shown or pasted in chat); vars in its `wrangler.toml`: `VAPID_SUBJECT`, `ALLOWED_ORIGINS`, `MET_USER_AGENT`.
- Vercel: `GITHUB_TOKEN` (fine-grained, Contents R/W on ais-photos AND ais-photos-pending), `UPLOAD_CODE`, `ADMIN_CODE`, optional `PHOTOS_REPO`, optional `PENDING_REPO` (default `tomandreas/ais-photos-pending`).

### Deploy order (always)
0. `taf-alerts` Worker (only when it changed or is new): `npx wrangler deploy` from `CentralMemories\workers\taf-alerts`; it must be live before a dashboard that has the TAF bell.
1. Worker first (Cloudflare dashboard: Workers & Pages > foreflight-ais > Edit code > paste `worker.js` > Deploy (all deployments so far are "Manually deployed", source Dashboard, verified by Tom 2026-11-17)) when the dashboard depends on new endpoints. Roll back under Deployments in the same Worker. No `wrangler.toml` exists.
2. Dashboard (`index.html` + `index.vNN.html` + `versions.json`, and any `api/*.js`) → push to WeatherDashboard (Vercel auto-deploys).
3. ForeFlight pack only when layers/icons/PDF change → Tom imports `AIS_Foreflight_Layer.zip` on the iPads.
4. After each build Tom commits and pushes the target repo (always `git pull` first). Memories and notes are committed to `CentralMemories` at the end of a build; `ChatGPT` only when the Worker source changed.

## Worker 1.10 — endpoints
- `/` KML for ForeFlight: params `bbox`, `types`, `vec`, `shape`, `maxage`, `mapheading`. Layers in the pack: AIS South (56–65.5N, 0–13E), AIS North (65–82N, 4–35E), AIS Tankers and Rigs (56–82N, 0–35E, types tanker,rig,heavylift).
- `/fixed.kml` Fixed Offshore Installations layer (refresh 60 s). `/fixed.json` same for dashboard (`sup:1` when shown via AIS).
- `/live.json` dashboard map: `?bbox=S,W,N,E` | `?mmsi=a,b` | `?name=EXACT`; `&air=1` adds aircraft. CORS to dashboard only.
- `/track.json?mmsi=…&min=60` breadcrumbs from BarentsWatch historic API (`historic.ais.barentswatch.no/v1/historic/tracks/{mmsi}/{from}/{to}`), cached 25 s.
- `/vessels.csv` (aircraft excluded), `/status` (version, ROT format, photos, `aisModel` full/basic).
- AIS source: `live.ais.barentswatch.no/v1/latest/combined?modelType=Full` (falls back to basic hourly if refused). Destination/ETA from Full model; ETA "1 Jan 00:00" = not set.
- Filters: MMSI 111… (SAR aircraft) **never in ForeFlight**; on dashboard only with `&air=1`. `HIDE_MMSI` hides vessels. SOG ≥102.2 kt = not available. Stale >30 min grey, removed >180 min.
- Photos: `photos.json` re-read every 2 min.

## WeatherDashboard Vessels (v1.19) — behaviour to preserve
- Wide screens (≥1100 px): one page scroll; TAF + LOOME side by side, Vessel Information full width below ("Vessel Information" heading aligned with "Live Traffic"). Phones: Vessels tab. "VESSELS ↓" button next to IFR/VFR switch.
- Search: choosing a vessel shows it alone ("← All results (n)"); card shows position age, SOG/COG, destination, ETA (LT), station ETA, mini-map (⤢ Expand), photos, upload. Save MMSI for listed vessels without MMSI (upload code).
- Upload checks: MMSI required only if vessel has none; Find MMSI (AIS lookup + picker); format `^[2-7]\d{8}$`; name≠AIS → hard stop ("Use AIS name"); MMSI not in AIS → "Upload anyway"; no duplicate MMSI; same name/different MMSI → "Add as separate"/"Go to existing".
- Photo approval (1.19 / admin 1.1): an upload passes all the checks above, then waits in the private repo `ais-photos-pending`; the public `photos.json`/`vessels.json` are untouched until Tom approves in `admin.html` (Pending tab; banner + count on sign-in, every 2 min and on return; tab title "(n)"). Approve (credit editable) runs the old publish steps (next free `<MMSI>-<n>.jpg`, `photos.json`, `vessels.json` incl. new vessels) and removes the item; Reject deletes it. If the queue repo is unreachable the upload is refused, never published directly. Save MMSI is NOT queued. The uploader sees "Thanks! The photo is waiting for approval…".
- Map (Leaflet 1.9.4 from cdnjs, OSM + OpenSeaMap seamarks [off by default on phones]): one shared canvas renderer `L.canvas({padding:0.15})` passed as map `renderer` — **never add a second canvas** (it swallows taps). Tiles `keepBuffer:1, updateWhenZooming:false`. Refresh 30 s. Ship symbols on canvas from zoom 7, names+speed from zoom 9, vectors 2 px grey from zoom 8. Aircraft layer (helicopter symbol, navy, no vectors).
- Layers panel: Tankers, Rigs & heavy-lift, Cargo, Service/offshore, Passenger, Fishing/other, Aircraft (SAR), Fixed offshore installations, Stations, Vessel names & speed, Vectors & turn curves, Seamarks, Only vessels with photos (saved in localStorage `ves.layers`).
- Selection: tap selects (ring, breadcrumbs, info box); ✕ keeps selection; tap same target again deselects; double tap <0.4 s ignored; collapsing card in list deselects.
- Breadcrumbs (selected target only): grey 3 px dots, no line, fade to 25 %; vessels 1 dot / 2 min for 60 min (±60 s); aircraft 1 dot / 30 s for 45 min (±15 s); gaps where no report.
- ETA to point: target = open sea, station, fixed installation, or vessel/aircraft (**intercept**: earliest meeting point, A at own speed, B constant course/speed; "No intercept at current speed"; A <0.5 kt → no ETA). Dashed line + label (LT), persisted in localStorage `ves.eta`, ✕ removes, Esc cancels.
- All ETAs in Norwegian local time "15:42 LT" (Europe/Oslo, DST automatic).
- Stations (dark blue stars, names): Holmengrå 60.85/4.4316, Fedje vest 60.7667/4.465, Skudefjorden 59.033/5.167, Crew Change Bergen 60.22883/4.51117, Ona Pilotboarding 62.933/6.45, Fruholmen 71.092/23.45, Crew Change Hammerfest 71.1505/23.07967, Grip Ytre 63.25/7.5983 (63°15.0'N 007°35.9'E, added 2026-11-15), Grip Indre 63.2333/7.6833 (63°14.0'N 007°41.0'E, added in 1.26). New stations go last in the list, because terminal rules refer to stations by position.
- Station ETA for tankers, rigs, heavy-lift: destination FROM>TO (separators `=>`,`->`,`>`,` - `), arrival port wins, then departure: Mongstad/NO MON → Holmengrå; Sture/NO STU → Fedje vest; Kårstø/NO KAR → Skudefjorden; Melkøya/NO MLK → Fruholmen; else nearest. Label "(to X)"/"(from X)".
- Theme: dark default; light theme uses petrol accent #27535C. Version shown in header (now "v1.29"); bump `page-version`, header, title tooltip, `versions.json` (+ `index.vNN.html`) each build.

## Frosted glass (Dashboard 1.24, fixed in 1.25) — how it works and how to roll back
- One `<style id="wd-glass-css">` block just before `</head>` and one `<script id="wd-glass-js">` just before `</body>`. Every rule is prefixed `html[data-wd-style=glass]`; the script returns at once without that attribute. No rule above the block was edited.
- **Rollback:** remove `data-wd-style="glass"` from the `<html>` tag (line 2), bump the version, push. The page then looks exactly like 1.23 and later features stay. Full copy of the old page: `versions/index.v23.html`. (Verified in the 1.24 test: without the attribute the computed styles are the 1.23 values.)
- TAF surfaces become glass by overriding the pane tokens `--surface`, `--surface2`, `--line` (translucent); `--bg` stays opaque (slider thumbs, inputs). Backdrop blur only where content passes behind: header, phone tabs, sticky flight panel, menus, dialog, toast, and the map overlays (Layers, Leaflet pop-up, ETA labels, Expand). Cards and list rows have translucent fills without blur (cheaper on iPad; the ground behind them is a soft gradient).
- Map overlays use the Frosted tint (`rgba(18,23,34,.78)` dark / `rgba(255,255,255,.80)` light, blur 14px). If panning stutters on an iPad, drop the backdrop-filter on `.vs-layers` / `.leaflet-popup-content-wrapper` (Solid). No canvas added; the single shared Leaflet canvas rule is untouched.
- Animations (off under `prefers-reduced-motion`): ripple + press on buttons, chips, IFR/VFR switch, Vessels buttons and phone tabs; springy theme knob; sliding tab indicator (`.wdg-ind`); bell swings when it becomes armed (MutationObserver on `.bell` gaining `on`); slider thumb grows while dragged and the time ticks; opened card content slides in; Layers panel pops in; ticked layer box pops; ship pop-up rises in. Not animated: anything drawn on canvas (TAF timelines, ships, selection ring).
- Background behind the glass: only a faint cool blue glow on the right plus the grid (Tom chose "Faint blue only" in 1.25; no amber, petrol or green glow).
- Summary rows (`.swr .srow`) must stay OPAQUE (glass colour layered over the page colour): the red swipe-to-remove button `.swdel` sits behind them (1.25 fix). Same for anything else that hides a control behind it.
- LOOME pane is not touched (its floating-glass restyle stays parked). WxWindow not changed.

## TAF Timeline v1.31 — behaviour to preserve
- Civil twilight lines (1.31): on the card strips (forecast strip + verdict bar) and the thin summary strips, an amber line (#ffc94a, 1 px, with a dark 1 px edge each side so it shows on the amber bar) at the start and end of civil twilight (sun −6°) at the aerodrome, from `coords` (`civilEdges(id)`, NOAA sunrise equation, within 1–2 min of LOOME's Astronomy Engine). No line on a day without a crossing (polar night without civil day, e.g. ENSB in December; midnight sun) and none without a position. Not a VFR DAY/NIGHT input. Legend in `#barNote`. Same code in WxWindow (v1.31). Colours not passed through `__wdC` (same in both themes).
- Positions (1.31): NOAA's list (`api/wx?list=NO`) gives all 81 Norwegian stations (checked 2026-12-06: every large/medium airport and all `minima.js` aerodromes). `FALLBACK_POS` in `buildIndex()` adds ENJA, ENUH, ENDP, ENQJ, ENQM, ENUB, ENUD, ENUN, ENUS, ENWA, ENWG, ENXW (weather at MET Norway, not in NOAA's list; OurAirports positions); NOAA wins where it has one.
- Change groups per OM Amendment 33, 8.1.8.3.5–6 (1.30): BECMG = worse of old and new until the change period ends. Disregard button (pilot's choice, per TAF issue, never automatic; `canDisc` next to `RE_WX`, stored as `g.disc`) on PROB30/PROB40 TEMPO (any weather) and on TEMPO, PROB30, PROB40 only when ALL their weather is showers/thunderstorms (`SH…`, `TS…`, `VCSH`, `VCTS`; also SQ, FC, GR, GS). Persistent weather or no weather code always counts. A saved tick on a group that may not be disregarded is ignored. Tag "n group(s) disregarded". Settings > Rules lists BECMG, TEMPO/PROB, PROB TEMPO and Disregard. Same code in WxWindow (v1.30).
- Minima validity (1.29): an always-visible line under the IFR/VFR switch, "Minima valid until DD.MM.YYYY" = the first AIRAC effective date after `AERO_DATA.airac`. Green; amber from 10 days before (with "(n days)"); red from that date ("Out of date: replace minima.js"). A published but not yet effective AIP change is only information in green (Tom has no early AIP data, so the file can only be updated on the effective date). The note under "Data and legend" uses the same colour. Light theme uses darker shades (#1b6b2a / #8a5700 / #b42318). Same code in WxWindow (dark colours only).
- The minima note lists every entry of `AERO_DATA.sup` ("incl. AIP SUP 52/2026 (LPV restrictions)"); approaches changed by a SUP show the SUP in their sub-line (`n`). Remove the SUP entries from `minima.js` when the SUP is cancelled.
- Flight sliders: flight time starts at 1:00 and counts as set; set departure OR ETA and the other is calculated (ETA first: departure = ETA − flight time, never before now). Departure, flight time and ETA are saved per device in `taft.flight` (only when departure and ETA are both set) and restored on load if the departure is still in the future. When the departure time has passed (checked every 30 s and on return to the app) or on Clear: blank departure/ETA, flight time 1:00, saved state removed. A changed flight time alone is not saved. Same code in WxWindow (v1.28).
- TAF bell (dashboard only): one bell on the TAF line of each card with a TAF. Outline = off, solid amber = armed. Tap: asks notification permission (first time), subscribes, tells the `taf-alerts` Worker, which remembers the TAF issue time that is current. One push when a TAF with a LATER issue time appears (new issue, amendment or correction), then the alert is deleted and the bell returns to an outline (server is the truth; the page syncs via `/status` on start and on return, and the service worker messages an open page when the push arrives). Tap a solid bell: cancels. TAF only, never METAR. Without push support (a Safari tab on iOS) the tap shows "Notifications only work in the app added to the Home Screen". Worker source of truth: `CentralMemories\workers\taf-alerts\`.

## TO-DO for next build
(none)
(previous builds — built 2026-12-06: Dashboard 1.29 / Vessels v1.19 / admin 1.1 / upload API v1.2: photo approval queue (private repo `ais-photos-pending`), Pending tab with notification in admin, upload message; no Worker change. Earlier built 2026-12-06: Dashboard 1.28 / TAF Timeline v1.31 and WxWindow 1.31: amber civil twilight lines on the TAF strips; position fallback for 12 Norwegian codes. Earlier: built 2026-12-04: Dashboard 1.27 / TAF Timeline v1.30 and WxWindow 1.30: TAF change groups per OM Amendment 33 (Disregard rules, group notes, Settings > Rules). Earlier: built 2026-12-02: Dashboard 1.26 / TAF Timeline v1.29 / Vessels v1.18: light-theme ETA time readable; station Grip Indre; `minima.js` to AIRAC 06/2026 with the 2027 AIRAC dates and AIP AIRAC SUP 52/2026 (6 LPV-only removed, 23 LPV lines to LNAV/VNAV or LNAV, 8 approaches added); "Minima valid until" line; WxWindow 1.29 with the same minima and validity line. Earlier: built 2026-11-17: Dashboard 1.25 glass fixes: summary rows opaque over the red swipe-to-remove button; warm glows removed, faint blue only. Earlier: built 2026-11-17: Dashboard 1.24 frosted glass (header, phone tabs, TAF Timeline, Vessels; LOOME unchanged; map overlays Frosted; tap animations; one-switch rollback, see Frosted glass below). Earlier built 2026-11-17: Dashboard 1.23 / TAF Timeline v1.28 (flight sliders 1:00 default, persistent, reset when the departure passes; TAF bell), WxWindow 1.28 (sliders), new Worker `taf-alerts` 1.0, `sw.js` push handlers. Earlier build 2026-11-15: Dashboard 1.22 / Vessels v1.17: new station Grip Ytre (63.25 / 7.5983), nearest-station logic only. Earlier build 2026-11-11: `api/vessel-photo.js` replaced with the content of the root `vessel-photo.js`, which restores the `setMmsi` action (Save MMSI); dashboard stays 1.21, `index.html` unchanged; CLAUDE.md component list and paths corrected. Earlier build 2026-11-06: WxWindow TAF Timeline v1.27 (aligned with the dashboard); calculator `sun-moon.html` LOOME 1.9; version history harmonized in all repos; deliveries are in each repo's local clone under `Repos\`)

## Design tools (plugins and skills)
Plugins and skills are managed by Claude under GM-022 (`CentralMemories\GENERAL_RULES.md`, "Plugins and skills"): use one only when the task needs it; this app's design language always wins over a skill's style advice. Fits this repo (also LOOME, WxWindow and the calculator LOOME copy): `animation-performance` (frosted glass, Leaflet map; never animate an element Leaflet positions, ST-13), `mobile-native` (phone use), `remove-animations`, `break-ui` for long vessel names and TAF text. A skill's advice never overrides the ripple rules.

## Decisions (rejected / settled — do not re-propose)
- ICAO location indicator on fixed installations (ForeFlight, dashboard info card, AIS info box, Worker `/fixed.json`, PDF): dropped by Tom, 2026-11-04. `data/icao_by_installation.json` is kept for reference only.
- LOOME: **moon** azimuth + elevation only (built, v1.9). No sun azimuth/elevation, and the sun and moon curve and its (screen-reader) label "Sun altitude through the day" stay exactly as before. Do not rename it.
- LOOME moon card: azimuth is true bearing with "°T" (integer); elevation is refraction-corrected, signed, one decimal, "Below horizon" under it when negative; no refraction wording. Twilight bands and lux calculation unchanged.
- The floating-glass UI concept (Tom liked it) is **parked**: do not restyle LOOME now. The moon graphic and the sun and moon curve stay exactly as they are; Tom will circle back if he decides on an upgrade.
- There are **three** LOOME copies: dashboard pane, stand-alone, and the AW169 calculator (`sun-moon.html`). Apply every LOOME change to all three.
- The stand-alone LOOME and the dashboard LOOME share the same code and version number (airport naming from v1.8: a large/medium airport within 10 NM names the place). Apply every LOOME change to both.

- WxWindow (stand-alone TAF Timeline, `wxwindow.vercel.app`, linked from the calculator) is kept in step with the dashboard TAF Timeline by hand: v1.27 on 2026-11-06, v1.28 on 2026-11-17, v1.29 on 2026-12-02 (same `minima.js` and validity line), v1.30 on 2026-12-04 (Amendment 33 change groups), v1.31 on 2026-12-06 (civil twilight lines, position fallback) (flight sliders; the TAF bell is dashboard-only, Tom 2026-11-17). Dashboard-only theming (`__wdC`, `COLORS` proxy, `__wdTaf`) is not ported. Every future TAF change must be applied to both.
- Calculator ops hours (`data/ops_hours.json`, `scripts/`, `.github/workflows/`) is left untouched by every build (Tom, 2026-11-06).
- Version harmonization (2026-11-06): `versions/` folder + root `versions.json` in every repo; a version log that had ended up in the LOOME repo was moved to the calculator repo.

- Station Grip Ytre (Tom, 2026-11-15): added as a normal station with **no terminal-to-station rule**; it is used only as the nearest station. Do not add a rule unless Tom names a terminal.

- TAF flight sliders (Tom, 2026-11-17): flight time defaults to 1:00; the saved flight times are cleared when the DEPARTURE time passes (not when the ETA passes); Clear also returns to 1:00.
- TAF bell (Tom, 2026-11-17): a NEW separate Worker `taf-alerts` (not inside `foreflight-ais`, to keep the SAR layer safe); any later TAF issue counts as new (amendments and corrections too); TAF only; one notification per tap; dashboard only (WxWindow is another site and would need its own subscription).
- AIP AIRAC SUP 52/2026 (Tom, 2026-12-02): "we have to adhere" (no CAA approval for the restricted LPV lines). Restricted LPV lines use the LNAV/VNAV or LNAV minima on the same chart (lowest Cat A OCH over the missed-approach gradients, the file's own convention); "LPV only" procedures are removed; approaches the workbook left out are added where they are now the best for their runway end.
- OM Amendment 33 TAF change groups (Tom, 2026-12-04): Disregard stays the pilot's choice (button), never automatic; `VCSH`/`VCTS` count as showers/thunderstorms; "Ignore wind" unchanged; METAR TREND still not used.
- Civil twilight lines (Tom, 2026-12-06): amber lines only, no night shading; marks start and end of civil twilight; position fallback for the 12 codes approved.
- Minima validity colours (Tom, 2026-12-02): green until 10 days before the next AIRAC date, amber for the last 10 days, red once passed; the "AIP change … was published" message stays green.
- Station Grip Indre (Tom, 2026-11-25): normal station, no terminal-to-station rule, nearest-station only (same as Grip Ytre).
- Frosted-glass design (Tom, 2026-11-17): approved from the mockup. Scope header + TAF + Vessels; LOOME stays as is (floating-glass for LOOME remains parked); map overlays Frosted; all mockup animations, off under reduced motion; WxWindow not changed. Must stay switchable with one attribute (`data-wd-style="glass"`) so it can be rolled back without losing later work. Built as 1.24 on 2026-11-17.

## Known items / on hold
- AIP timing (Tom, 2026-12-02): Tom has no access to early AIP data, so `minima.js` can only be checked and updated on the AIRAC effective date itself (next: 21.01.2027, AMDT 01/2027). A reminder with a tick box is in the family calendar (FamilyDashboard Annet, D1 `other` id 56). On that day the "Valid until" text turns red until the update is pushed.
- Frosted-glass mockup (Tom asked 2026-11-17; approved the same day; built as 1.24): private claude.ai page https://claude.ai/artifact/DMPZmqTXbBrZoKEG2YvTiE (example data; TAF cards, LOOME card, Vessels map with layers/info box, Glass/Frosted/Solid switch for map overlays, tap animations: ripple, bell swing, spring theme switch, sliding tabs, layers pop-in, checkbox pop). Not in the app; source kept only in that page. The parked floating-glass decision for LOOME still stands.
- TAF bell: Tom confirmed on his iPhone (home-screen app) on 2026-11-17 that it works (bell armed through the live `taf-alerts` Worker, waiting for the next TAF). Android/desktop untested. `taf-alerts` deploy is Tom's step (the device shell cannot reach api.cloudflare.com).
- Point 5 (disable zoom animation on phones) — on hold unless iOS reloads persist.
- LOOME internal scroll restore doesn't apply on wide screens (single page scroll) — accepted.
- The calculator's `versions.json` is stale for every page except `sun-moon.html` (last entries 2026-09-30; their archive copies exist in no repo). Re-log them when those pages are next changed.
- Photos: 63 vessels+ in ais-photos; credits shown under each image.
- Colleague's vessel-photo app (Tom, 2026-12-06): one database, Tom's. His server only READS `https://tomandreas.github.io/ais-photos/photos.json` (keyed by MMSI → `[{file, credit}]`, images at the same base URL; public, CORS `*`, cached 10 min) — no build or code needed. Curator codes (personal write access via the Vercel API, "Option B") were planned and dropped because he only needs read access; revisit if he should also upload or edit.
- Photo approval (Tom, 2026-12-06): only photos are approved (to stop inappropriate pictures); Save MMSI stays immediate; notification only on the admin site (no push). Built as 1.29.
- Photo privacy (Tom, 2026-12-06): level A chosen — only pending uploads are private; approved photos stay public on GitHub Pages (ForeFlight and the colleague keep reading them). Fully private (B: private repo, Vercel/Worker proxies, read keys) was not chosen; reconsider only if photo rights become the concern.

## Testing
Testing on Legion without Playwright (used for 1.24/1.25, 2026-11-17): Playwright is not installed there. Serve the clone with `python -m http.server 8765 --bind 127.0.0.1` (background), open `http://127.0.0.1:8765/index.html` in the Claude browser pane, add a few aerodromes and press "Load sample" (`#demoBtn`) for TAF data, then use viewport presets (375, 768, 1180, 1366) and the theme switch. Expected console errors there: 404 for `api/` (Vercel functions) and CORS from the Worker (it only answers the dashboard origin), so Vessels shows no ships locally. Stop the server afterwards.

The Playwright scripts used so far (`sweep.py` full regression across 5 viewports/themes, `seltest.py` selection/ETA, `zoometa.py` out-of-view ETA, `leak2.py` canvas/tile memory) are **not in this repo** (kept with Tom from the original handover). If they are missing, write fresh Playwright checks that mock the Worker/GitHub; with the device shell, also test against the live Worker.
