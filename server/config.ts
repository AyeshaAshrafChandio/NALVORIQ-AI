import 'dotenv/config';
import fs from 'fs';
import path from 'path';

export interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export const firebaseConfig = loadFirebaseConfig();

export const serverConfig = {
  port: Number(process.env.PORT) || 3000,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  appUrl: process.env.APP_URL?.trim() || 'http://localhost:3000',
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME?.trim() || '',
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY?.trim() || '',
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET?.trim() || '',
  adminSetupSecret: process.env.ADMIN_SETUP_SECRET?.trim() || '',
  adminBootstrapEmail: process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || '',
};

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    serverConfig.cloudinaryCloudName &&
      serverConfig.cloudinaryApiKey &&
      serverConfig.cloudinaryApiSecret &&
      !serverConfig.cloudinaryCloudName.startsWith('MY_') &&
      !serverConfig.cloudinaryApiKey.startsWith('MY_') &&
      !serverConfig.cloudinaryApiSecret.startsWith('MY_')
  );
}

export function isGeminiConfigured(): boolean {
  return Boolean(serverConfig.geminiApiKey && serverConfig.geminiApiKey !== 'MY_GEMINI_API_KEY');
}

export function validateStartupConfiguration(): {
  ok: boolean;
  warnings: string[];
  errors: string[];
} {
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!firebaseConfig) {
    errors.push(
      'firebase-applet-config.json is missing or contains placeholder values. Run Firebase provisioning.'
    );
  }

  if (!isGeminiConfigured()) {
    warnings.push(
      'GEMINI_API_KEY is not configured. AI agent endpoints will return 503 until GEMINI_API_KEY is set.'
    );
  }

  if (!isCloudinaryConfigured()) {
    warnings.push(
      'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are not configured. Media uploads will return 503 until configured.'
    );
  }

  return {
    ok: errors.length === 0,
    warnings,
    errors,
  };
}
