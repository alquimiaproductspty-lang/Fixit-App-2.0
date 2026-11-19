export const APP_VERSION = "1.0.2";
export const APP_BUILD_DATE = "18 de noviembre, 2026";
export const APP_BUILD_TIMESTAMP = "2026-11-18T16:15:00Z";
export const APP_RELEASE_NOTES = "Actualización PWA v1.0.2: Auto-actualización Network-First para móviles, navegación inferior estilo Copeland y módulo de Reporte de Cierre con cámara.";

export interface AppVersionInfo {
  version: string;
  buildDate: string;
  buildTimestamp: string;
  releaseNotes: string;
}

export function getAppVersionInfo(): AppVersionInfo {
  return {
    version: APP_VERSION,
    buildDate: APP_BUILD_DATE,
    buildTimestamp: APP_BUILD_TIMESTAMP,
    releaseNotes: APP_RELEASE_NOTES,
  };
}
