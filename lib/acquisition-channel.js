import '../app/acquisition-context.js';

// The same implementation is loaded as a classic script on static public pages.
export function classifyAcquisitionSource(source, medium) {
  return globalThis.HablaAcquisition.classifyAcquisitionSource(source, medium);
}
