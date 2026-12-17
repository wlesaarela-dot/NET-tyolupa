// Node-globaalit, joita palvelinkoodi käyttää
export const process = { env: { SSE_MAX_SECONDS: '0' }, exit() { throw new Error('process.exit'); }, on() {} };
export { Buffer } from 'buffer';
const wrapT = (fn) => (...a) => { const id = fn(...a); return { id, unref() { return this; }, ref() { return this; }, [Symbol.toPrimitive]: () => id }; };
export const setInterval = wrapT(globalThis.setInterval.bind(globalThis));
export const setTimeout = wrapT(globalThis.setTimeout.bind(globalThis));
export const clearTimeout = (t) => globalThis.clearTimeout(t?.id ?? t);
export const clearInterval = (t) => globalThis.clearInterval(t?.id ?? t);
export const __dirname = '/srv/server';
