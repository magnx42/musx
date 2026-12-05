/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** « 1 » pendant les tests e2e : la sortie audio est coupée (voir audio/engine.ts). */
  readonly VITE_MUTE_AUDIO?: string
}
