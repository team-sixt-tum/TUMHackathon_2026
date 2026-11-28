/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CAR_NPCS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
