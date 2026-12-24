/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string
  readonly VITE_FIREBASE_PROJECT_ID?: string
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string
  readonly VITE_FIREBASE_APP_ID?: string
  readonly VITE_FIREBASE_MEASUREMENT_ID?: string
  readonly VITE_FUNCTIONS_BASE_URL?: string
  readonly VITE_FUNCTIONS_REGION?: string
  readonly VITE_ADMIN_EMAIL?: string
  readonly VITE_DEMO_MODE?: string
  /** Relés de encontro da mesa, separados por vírgula (testes sem internet). */
  readonly VITE_MESA_RELAYS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
