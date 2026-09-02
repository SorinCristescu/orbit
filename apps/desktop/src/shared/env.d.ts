/// <reference types="vite/client" />

/** Names only — URLs, never keys (PRD §3.1). Values live in .env.local. */
interface ImportMetaEnv {
  readonly VITE_CONVEX_URL: string;
  readonly VITE_CONVEX_SITE_URL: string;
  readonly MAIN_VITE_CONVEX_URL: string;
  readonly MAIN_VITE_CONVEX_SITE_URL: string;
  readonly MAIN_VITE_WEB_URL: string;
}
