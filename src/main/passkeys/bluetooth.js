// Hears what phones call out nearby. For the Mac: Windows offers phones in its own passkey window, and on Linux it takes the
// administrator's rights.
import { createRequire } from 'node:module';

const SERVICES = new Set(['fff9', 'fde2']); // FIDO's, and the one Google used before
const short = (uuid) => uuid.replace(/^0000([0-9a-f]{4})00001000800000805f9b34fb$/i, '$1').toLowerCase();
export const hears = process.platform === 'darwin';

let radio;
let state = 'unknown';
/** Calls found(data) until the returned function is called. fail(Error('bluetooth')) if it's off or not allowed. */
export function near(found, fail) {
  try {
    if (!radio) {
      const Radio = createRequire(import.meta.url)('@stoprocent/noble/lib/mac/bindings.js');
      radio = new Radio();
      radio.setMaxListeners(20);
      radio.on('stateChange', (s) => { state = s; });
      radio.start();
    }
  } catch (err) { console.warn('Bluetooth:', err.message); fail(new Error('bluetooth')); return () => {}; }
  const heard = (_id, _address, _type, _connectable, a) => { for (const s of a?.serviceData ?? []) if (SERVICES.has(short(s.uuid))) found(Buffer.from(s.data)); };
  const change = () => { if (state === 'poweredOn') radio.startScanning(null, true); else if (['poweredOff', 'unauthorized', 'unsupported'].includes(state)) fail(new Error('bluetooth')); };
  radio.on('discover', heard);
  radio.on('stateChange', change);
  change();
  return () => { radio.off('discover', heard); radio.off('stateChange', change); if (state === 'poweredOn') radio.stopScanning(); };
}
