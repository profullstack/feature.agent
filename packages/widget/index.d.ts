export interface FeatureAgentOptions {
  /** feature.agent server. Default https://feature.agent.pit.world */
  api?: string;
  /** The toolbar icon opens the panel. Default true. Set false and send {fa: 'toggle'} to a tab yourself. */
  openOnAction?: boolean;
  /** Path of content.js inside your extension, used to open the panel on tabs that were open before install. Default 'feature-agent/content.js'. */
  contentScript?: string;
  /** A name for this install's account key, shown in the dashboard. Default 'extension'. */
  label?: string;
}

export interface FeatureAgent {
  /** Make the browser's registered user scripts match the features that are switched on. */
  sync(): Promise<{ ok: boolean; registered?: number; reason?: string }>;
  /** Open or close the panel in a tab. */
  toggle(tab: { id?: number }): Promise<void>;
  /** Call the feature.agent API as this install's account. */
  api(path: string, init?: { method?: string; body?: unknown }): Promise<any>;
}

/** Call once at the top level of your Manifest V3 service worker. */
export function installFeatureAgent(options?: FeatureAgentOptions): FeatureAgent;

export interface Feature {
  id: string;
  root_id?: string;
  name: string;
  summary?: string;
  origin: string;
  matches?: string[];
  hosts?: string[];
  version?: number;
  js: string;
  css?: string;
}

export const RUNTIME_VERSION: number;
/** JavaScript source that runs one feature in a page (the `fa` object plus the feature's code). */
export function wrapFeature(feature: Feature, options?: { transport?: 'extension' | 'userscript'; replace?: boolean }): string;
/** A feature as a standalone .user.js for Tampermonkey or Violentmonkey. */
export function userscript(feature: Feature, options?: { site?: string }): string;
