# NALVORIQ AI

**Tagline:** Report Early. Respond Smartly. Prevent Urban Flooding.

NALVORIQ AI is a full-stack, agentic civic-tech platform built for **DevFest Pakistan 2026 Buildathon**. Residents report blocked drains, overflowing gutters, and urban flooding with real photo/voice evidence and GPS/map coordinates; a real tool-using Gemini agent analyzes issues, checks nearby duplicates, and recommends verified cleanup teams; administrators review, approve, or reject assignments and final completions; and cleanup crews submit before-and-after proof stored on **Cloudinary Free Plan** and **Cloud Firestore**.

---

## Core Architecture

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Leaflet + OpenStreetMap (with optional ~150m public coordinate privacy offset)
- **Backend:** Node.js, Express, TypeScript (`server.ts`, `server/agent.ts`, `server/uploads.ts`, `server/cloudinary.ts`, `server/authRoutes.ts`)
- **Database & Auth:** Cloud Firestore (`firebase-applet-config.json`), Firebase Authentication (Google Sign-In + Email/Password + Password Reset), and hardened Firestore Security Rules (`firestore.rules`)
- **Media Storage (Zero Paid Firebase Storage):** Authenticated SHA-1 signed uploads to **Cloudinary Free Plan** (`/api/uploads/image`, `/api/uploads/audio`, `DELETE /api/uploads/:assetId`) with magic-byte validation, size caps, and ownership tracking in Firestore `/media_assets/{assetId}`. No local disk storage or silent fallback.
- **AI Agent:** `@google/genai` (`gemini-4-hydrogen`) executing real backend tools (`analyze_drain_image`, `extract_report_details`, `find_duplicate_reports`, `assess_urgency`, `get_report_details`, `get_available_teams`, `recommend_team_assignment`, `create_cleanup_task`, `verify_cleanup_evidence`, `update_report_status`, `get_report_history`) with auditable execution traces.

---

## Environment Variables & Secrets

Copy `.env.example` to `.env` (or configure in AI Studio **Secrets** / Google Cloud Secret Manager):

| Variable | Required | Where to Obtain | Description |
|---|---|---|---|
| `GEMINI_API_KEY` | Yes | Google AI Studio / Google Cloud Gemini API | Server-side key for Gemini Vision, tool-calling agent, voice transcription, and before/after verification. Never exposed to browser. |
| `CLOUDINARY_CLOUD_NAME` | Yes (for uploads) | Cloudinary Dashboard (Free Plan) | Cloudinary cloud name. |
| `CLOUDINARY_API_KEY` | Yes (for uploads) | Cloudinary Dashboard (Free Plan) | Cloudinary API key used on server. |
| `CLOUDINARY_API_SECRET` | Yes (for uploads) | Cloudinary Dashboard (Free Plan) | Server-only secret for SHA-1 signed uploads & asset deletion. Never exposed to browser. |
| `ADMIN_SETUP_SECRET` | Recommended | Generate random passphrase | Optional secret required on `/api/auth/bootstrap-admin` during first-run admin claim. |
| `ADMIN_BOOTSTRAP_EMAIL` | Optional | Your verified Google email | Optional fallback restriction if `ADMIN_SETUP_SECRET` is unset. |
| `PORT` | Optional (`3000`) | Runtime | Express HTTP port (`3000` in preview / Cloud Run). |
| `APP_URL` | Optional | Cloud Run service URL | Public URL where app is hosted. |
| `GOOGLE_CLOUD_PROJECT` | For Cloud Run | Google Cloud Console | Project ID for Cloud Run deployment & billing credits. |

---

## Cloudinary Free Plan Setup (No Firebase Storage Needed)

Firebase Storage has been **completely removed**. To enable photo, voice note, and before/after evidence uploads:

1. Create a free account at [cloudinary.com](https://cloudinary.com/).
2. From the Cloudinary **Programmable Media Dashboard**, copy **Cloud Name**, **API Key**, and **API Secret**.
3. Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in your environment / Secrets panel.
4. Restart the server. All uploads validate MIME type, magic bytes, and size on the backend before signing and uploading directly to Cloudinary (`naliwatch/reports/*`, `naliwatch/voice/*`, `naliwatch/evidence/*`) and registering ownership in Firestore `media_assets`.

---

## Secure First-Run Administrator Bootstrap

Hardcoded admin emails have been completely removed. To grant the first administrator:

1. Sign in via Google or Email/Password in the app.
2. Open **Account & Profile**.
3. Use the **Administrator Setup** card (`POST /api/auth/bootstrap-admin`) to claim the one-time `/system/admin_bootstrap` lock (entering `ADMIN_SETUP_SECRET` if configured on the server).
4. Once claimed, `firestore.rules` permanently locks `/system/admin_bootstrap`; additional admins or cleanup team members are promoted exclusively by existing administrators in **Admin Console -> Users & Roles**.

---

## Local Installation & Testing

```bash
npm install
npm run lint
npx eslint firestore.rules
npm run build
npm run dev
```

Run deterministic unit tests (geo matching, validation, privacy coordinates, status transitions, Cloudinary signing, security invariants):

```bash
npx --yes tsx --test src/shared/geo.test.ts src/shared/validation.test.ts firestore.rules.test.ts
```

---

## Deploying to Google Cloud Run

```bash
gcloud auth login
gcloud config set project YOUR_GCP_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com generativelanguage.googleapis.com

gcloud run deploy nalvoriq-ai \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --port 3000 \
  --set-env-vars "NODE_ENV=production,GOOGLE_CLOUD_PROJECT=YOUR_GCP_PROJECT_ID,CLOUDINARY_CLOUD_NAME=YOUR_CLOUD_NAME,CLOUDINARY_API_KEY=YOUR_API_KEY" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest,CLOUDINARY_API_SECRET=CLOUDINARY_API_SECRET:latest,ADMIN_SETUP_SECRET=ADMIN_SETUP_SECRET:latest"
```

Add your deployed `*.run.app` domain to **Firebase Console -> Authentication -> Settings -> Authorized domains** so Google Sign-In works in production.
