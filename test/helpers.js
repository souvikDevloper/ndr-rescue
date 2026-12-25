import { MemoryStore } from '../src/store/memory.js';
import { Service } from '../src/service.js';
import { TmsClient } from '../src/tms/client.js';
import { MockTms, NOW } from './mock-tms.js';

let serial = 0;

/** A service wired to the mock TMS. The model is off unless askModel is given. */
export function world({ askModel, now = NOW } = {}) {
  const mock = new MockTms();
  const store = new MemoryStore();
  const service = new Service({
    store,
    askModel,
    useModel: !!askModel,
    now: () => now,
    makeTms: ({ apiKey }) => new TmsClient({ baseUrl: 'http://tms', apiKey, fetch: mock.fetch, sleep: async () => {} }),
  });
  const open = async (ndr = {}, source = 'eval') => {
    const full = mock.add({ awb: `AWB${++serial}`, ...ndr });
    const id = await service.open({ apiKey: 'tms_test', ndr: full, source });
    return {
      id,
      awb: full.awb,
      ndr: full,
      get: () => store.getCase(id),
      tms: () => mock.shipments.get(full.awb),
      say: async (text) => (await service.message(id, text)).map((m) => m.text).join('\n'),
    };
  };
  return { mock, store, service, open };
}
