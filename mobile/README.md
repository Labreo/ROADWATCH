# ROADWATCH mobile

Expo (SDK 58) app for citizens: report road damage with a photo, feel potholes while riding (Bump Radar), follow reports, and see who owns each road and what it cost.

## Stack
- Expo Router (file routes in `src/app`), custom glass tab bar (`src/components/TabBar.tsx`)
- HeroUI Native components + Uniwind (Tailwind v4): theme in `global.css`
- `expo-maps` (Apple Maps on iOS, Google Maps on Android), `expo-image-picker`, `expo-location`, `expo-sensors`
- Supabase for data, photos, live updates and the AI photo check (`src/lib/supabase.ts`, `src/lib/api.ts`, `src/lib/queries.ts`); TanStack Query caches it

## Backend: Supabase project `roadwatch` (Mumbai)
Everything lives in `../supabase`:
- `migrations/`: schema (PostGIS), row-level security, and the database functions the app calls
  (`file_report`, `confirm_report`, `submit_ride`, `nearby_reports`, `resurface_stretches`, `city_overview`, `rti_request`, `my_reports`, `bump_spots`).
  Tables are read-only to the public API; every write goes through one of those functions.
- `functions/analyze-photo`: Edge Function that asks Gemini what an uploaded photo shows (one call per photo, cached).
- `functions/street-scan` and `functions/street-photo`: potholes found in public Mapillary street photos (see below).
- Photos go to the public `report-photos` bucket (5 MB, images only, no overwrites).
- New and changed reports stream to the app over Supabase Realtime.

`mobile/.env.local` (git-ignored) holds the project URL and the **publishable** key. Never put the service-role key in the app.

One-time project settings (both done for project `roadwatch` on 29 Nov 2026):
1. **Edge Functions → Secrets**: add `GEMINI_API_KEY` (turns on the photo check).
2. **Authentication → Sign In / Providers**: turn on **Allow anonymous sign-ins** (gives each install a quiet account for "Mine" and one vote per person).
3. Secrets `MAPILLARY_TOKEN` (read-only client token of the "ROADWATCH" app on Mapillary) and `SCAN_KEY` (same value as `ROADWATCH_SCAN_KEY` in the git-ignored `../.roadwatch-secrets`), both set 30 Nov 2026.

Android maps need `GOOGLE_MAPS_ANDROID_KEY` in `mobile/.env.local`; `app.config.ts` passes it to the build. The key is restricted to Maps SDK for Android and package `in.roadwatch.app` with the Expo debug certificate (SHA-1 `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25`); add the release certificate's SHA-1 in Google Cloud before a Play Store build. iOS uses Apple Maps and needs no key.

## Run
The app needs a development build (native maps and sensors are not in Expo Go).

```bash
npm install
npx expo run:ios        # or: npx expo run:android
```

## Screens
| Tab | What it does |
|---|---|
| Map | Open reports near you on a native map, plus blue camera pins for damage spotted in street photos; tap one for details |
| Ride | Bump Radar: live jolt meter; uploads jolts when the ride ends; 3 jolts from 2 rides by 2 different people within 15 m files a report |
| ＋ | Report: photo → AI check → "already reported?" → file |
| Reports | Open / near me / to check / mine / fixed, pull to refresh |
| City | Rain warning (Open-Meteo, next 24 h), open reports, deadline compliance, spend vs sanction, stretches to resurface, contractor scorecards, corridors |

Report detail: photo, map, "Look around in Street View" (opens Google Maps through its official Maps URL; no imagery is copied or stored), who's responsible (owner, contractor, money spent, warranty: "the contractor must repair this at no cost"), progress, "I see it too: +1", "Marked fixed, but it isn't" (reopens and escalates), and an RTI request drafted from the record.

Pothole reports show the crater **in 3D** (`src/components/Pothole3D.tsx`, `src/lib/pothole3d.ts`: three.js on `expo-gl`, drag to turn, pinch to zoom), sized from the photo check or a typical pothole, with an "after rain" water fill, hole volume and hot-mix asphalt to fill it (2.35 kg/L compacted + 15%).

**Bump Radar keeps running with the screen off** (`src/lib/rideSession.ts`): a background location task keeps the app alive (iOS location background mode; Android foreground-service notification "Bump Radar is on"), the motion listener keeps feeding the detector, and every jolt is saved on the phone as it happens. A ride interrupted by a closed app or no signal shows as "Unsent ride: Send / Discard". If the person allows only "While using", the ride runs in the foreground and the screen says so. Motion comes from `src/lib/motionSource.ts`. On Android it is the app's own module `modules/ride-motion` (Kotlin): expo-sensors' DeviceMotion stops its sensors when the app goes to the background, only delivers readings on screen frames, and samples at about 5 Hz without an extra permission, so it cannot feel a locked ride. RideMotion reads the accelerometer and gyroscope at 100 Hz on its own thread and holds a partial wake lock only during a ride (WAKE_LOCK permission). It is Android-only and needs a native rebuild (`npx expo run:android`); it compiles (`cd android && ./gradlew :ride-motion:compileDebugKotlin`, Android SDK in `/opt/homebrew/share/android-commandlinetools`, 30 Nov 2026); a full app build also needs the NDK. On iOS, DeviceMotion keeps delivering in the background while the ride's location session runs. Some phones may still pause sensors while locked; `RideCoverage` (in `src/lib/bumpDetector.ts`) measures riding time with no motion data, and the end-of-ride message says how long went unchecked instead of silently missing potholes. Needs a real phone ride to confirm (simulators have no motion sensor).

Ride has a "How Bump Radar works" explainer: gravity removal, the noise and speed gates, why one ride never files a report, and what leaves the phone.

## Damage spotted in street photos (Mapillary)
`../scripts/street-scan.sh <road_id>...` (`MAX=` photos per road, default 12) runs the `street-scan` Edge Function: it asks Mapillary for photos in the ~1 km squares a road crosses, keeps those taken within 12 m of the road, one per 30 m, newest first, skips any checked before, and has Gemini look at each. Every answer is stored in `street_scans`; a photo is a **candidate** only if two models agree (`street_is_candidate()`): the first look (any Gemini model) must see clear damage on the carriageway, not minor, with confidence ≥ 0.7 (on an unpaved dirt or gravel road only debris or standing water counts), and then a stronger model takes a second, sceptical look. The second look uses full Gemini models, or Claude Haiku through the Concentrate.ai gateway (`CONCENTRATE_API_KEY` secret, paid, about a tenth of a US cent per photo) when Gemini's free quota is used up. `{"reverify": true}` gives older flags the second look. Candidates within 15 m of each other show as one blue pin (`street_candidates()`).

A candidate is a guess (the AI can be wrong, the photo can be years old), so nothing goes to the road owner until someone **within 60 m** answers in the app (`src/app/street/[id].tsx` → `vote_street_candidate`): "It's still there" files a report (`detected_by = 'street_photo'`, routed like any other) or +1s the open report already on that spot; two "It's gone or fixed" answers take the pin off the map.

Licence and terms: Mapillary images are CC BY-SA 4.0. The app credits the photographer and date under every photo and links to it on Mapillary. Images are never copied or stored: `street-photo` redirects to Mapillary's own short-lived image URL (and serves only flagged photos). Only the image id, position, date, username and the AI answer are kept. Google Street View is **only** a link to Google Maps; its imagery is never analysed or stored (Google's terms forbid it).

Gemini quota: on the free tier each model has a small daily limit. `street-scan` and `analyze-photo` go through every model in their list (`gemini-2.5-flash`, `gemini-flash-latest`, `gemini-3.5-flash`, …) for `GEMINI_API_KEY`, then again for `GEMINI_API_KEY_2` (a key from a second Google project, with its own free quota), skipping any that are used up, retired or slow. When all are used up, scans stop with "quota" failures until the next day and the app's photo check says it is busy (reports can still be filed). First scan, 30 Nov 2026: 473 photos on 72 Goa roads. The first look flagged 18; I checked several by eye and they were false alarms (blur, hairline cracks, garbage beside the road), so the second look was added, and it rejected all 18. The same second look does flag a real pothole photo (pothole, medium, 0.9), so it is strict, not blind. Goa's Mapillary photos are mostly dry-season drives on main roads; expect few flags until monsoon-season photos exist.

## Places with real map data
Ponda, Panaji, Mapusa and Margao (Salcete) use real OpenStreetMap boundaries and named main roads (`supabase/data/goa-osm-2026-11-29`). Mumbai rows are invented demo data. Pothole reports come only from citizens, Bump Radar and street photos a citizen has confirmed on site; none are invented for Goa.

## Data
`../scripts/export-for-supabase.sh` exports the India rows of the local FastAPI database; `../scripts/test-supabase-schema.sh` rebuilds a scratch local copy with Supabase stand-ins to test migrations before applying them. Rows marked `source = 'sample'` are invented Mumbai demo data; `source = 'osm'` rows (Ponda, Goa) use real OpenStreetMap geometry.

## Preview screens in a browser
Only for looking at layouts (no map, sensors or 3D): `npm i --no-save @radix-ui/react-dialog` once, then `npx expo start --web`. `src/lib/webShim.web.ts` and `src/components/RoadMap.web.tsx` stand in for native-only pieces; phones never load them. A `[colorKit.RGB]` console error on web comes from heroui-native parsing theme colours and does not happen on phones.

## Checks
```bash
npx tsc --noEmit && npx expo lint
npm test        # Bump Radar detector on synthetic motion data (tests/bumpDetector.test.mjs)
```
