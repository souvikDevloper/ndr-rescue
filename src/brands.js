// Per-brand settings: tone of the greeting, what the agent may do, and languages.
// Defaults live here; the ops lead can change them from the console (stored per tenant).
import { LANGUAGES } from './agent/replies.js';

export const ACTIONS = ['reattempt', 'address', 'prepaid', 'rto'];
export const TONES = ['formal', 'friendly', 'playful'];
const TONE_BY_BRAND = {
  'Bombay Shaving Co': 'friendly',
  'Lenskart Lite': 'formal',
  'Sugar Cosmetics': 'playful',
  'The Souled Store': 'playful',
  Bewakoof: 'playful',
  Mamaearth: 'friendly',
  Plum: 'friendly',
  Snitch: 'playful',
  Wakefit: 'formal',
  boAt: 'friendly',
};
export const BRANDS = Object.keys(TONE_BY_BRAND);

export const defaults = (brand) => ({ tone: TONE_BY_BRAND[brand] || 'friendly', actions: [...ACTIONS], languages: [...LANGUAGES] });

export async function brandConfig(store, tenant, brand) {
  const saved = await store.getValue(`brands#${tenant}`);
  return { ...defaults(brand), ...(saved?.[brand] || {}) };
}

export async function allBrandConfigs(store, tenant) {
  const saved = (await store.getValue(`brands#${tenant}`)) || {};
  return Object.fromEntries(BRANDS.map((brand) => [brand, { ...defaults(brand), ...(saved[brand] || {}) }]));
}

/** Returns an error string, or null when saved. */
export async function saveBrandConfig(store, tenant, brand, input) {
  if (!BRANDS.includes(brand)) return 'Unknown brand';
  if (!TONES.includes(input.tone)) return `tone must be one of ${TONES.join(', ')}`;
  const actions = ACTIONS.filter((action) => input.actions?.includes(action));
  const languages = LANGUAGES.filter((language) => input.languages?.includes(language));
  if (!actions.length || !languages.length) return 'Keep at least one action and one language';
  const saved = (await store.getValue(`brands#${tenant}`)) || {};
  await store.putValue(`brands#${tenant}`, { ...saved, [brand]: { tone: input.tone, actions, languages } });
  return null;
}
