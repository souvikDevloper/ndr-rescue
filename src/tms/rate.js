// Shared rate budget. The TMS counts calls per clock minute (seen in its Retry-After),
// so we count the same way, in the store, across every running instance.
import { config } from '../config.js';

/** @param {'interactive'|'bulk'} lane bulk work gets a smaller share so customers never queue behind polling */
export function rateSlot(store, tenant, lane = 'interactive', now = () => Date.now()) {
  const limit = lane === 'bulk' ? config.rateBulk : config.rateInteractive;
  return async () => {
    const at = now();
    const minute = Math.floor(at / 60000);
    const allowed = await store.takeRate(`tms#${tenant}#${minute}`, limit);
    return allowed ? 0 : 60000 - (at % 60000) + 50 + Math.random() * 500;
  };
}
