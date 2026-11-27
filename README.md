# ROCK HUNTER AI

Real-time AI-powered mineral and precious stone field hunting platform combining live rear camera scanning, smartphone hardware sensors, GPS, Google Gemini (`gemini-4-hydrogen`), and Groq (`llama-4-scout` + `llama-3.3-70b-versatile`) with a unified three-criteria discovery engine.

## Architecture Overview
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Leaflet (OpenStreetMap), WebRTC `getUserMedia`, Web Audio API (5-beep discovery alarm), Generic Sensor / DeviceOrientation / DeviceMotion APIs, and `vite-plugin-pwa`.
- **Backend**: Express + TypeScript (`server.ts`) exposing `/api/analyze-candidate`, `/api/minerals`, `/api/discoveries`, `/api/routes`, and `/api/settings` with IP rate-limiting and Firebase Auth ID token verification.
- **Database**: PostgreSQL (Cloud SQL) managed via Drizzle ORM (`src/db/schema.ts`), plus local Guest Field Mode persistence in the browser.
- **Mobile Hybrid**: Progressive Web App (iOS Safari & Android Chrome installable) + Capacitor configuration (`capacitor.config.ts`) for Android & iOS native packaging.

## API Configuration (`.env`)
1. Copy `.env.example` to `.env` (or configure secrets in AI Studio **Settings > Secrets**).
2. Set `GEMINI_API_KEY` (Google AI Studio / Gemini API key).
3. Set `GROQ_API_KEY` (Groq Console key from `https://console.groq.com/keys`).
4. Database variables (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`) are injected automatically by Cloud SQL runtime.

## Localhost Startup
```bash
npm install
npm run dev
```
For production build and start:
```bash
npm run build
npm start
```

## Android & iOS Hybrid Build (Capacitor)
```bash
npm run build
npm install @capacitor/cli @capacitor/android @capacitor/ios
npx cap add android
npx cap add ios
npx cap sync
npx cap open android   # Builds APK/AAB in Android Studio
npx cap open ios       # Builds IPA in Xcode (macOS)
```
Ensure `AndroidManifest.xml` includes `CAMERA`, `ACCESS_FINE_LOCATION`, and `HIGH_SAMPLING_RATE_SENSORS`, and `Info.plist` includes `NSCameraUsageDescription`, `NSLocationWhenInUseUsageDescription`, and `NSMotionUsageDescription`.

## Verification & Testing Checklist
- **TypeScript & Build**: Run `npm run lint` and `npm run build`.
- **Camera & Tracking**: Open `LIVE SCANNER`, grant rear camera permission, pan across textured rocks; verify bounding boxes track without freezing the preview.
- **Dual AI + 3-Criteria Filter**: Trigger analysis via live stream or `Analyze Photo` upload; verify Gemini + Groq return a single unified `TAKE!`, `DO NOT TAKE!`, or `UNCERTAIN - DO NOT TAKE.` banner.
- **Five-Beep Alarm**: Test via `SETTINGS -> Test 5-Beep Alarm` and confirm cooldown prevents repeating on the same candidate.
- **Sensors & GPS**: Verify Magnetometer, Gyroscope, Accelerometer, Barometer, and GPS clearly show live values or honest unavailability on unsupported browsers.
