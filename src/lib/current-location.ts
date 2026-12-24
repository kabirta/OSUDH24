import {isWestBengalPin, WEST_BENGAL_ONLY_MESSAGE} from '../../shared/delivery-region.mjs';

export interface LocatedDeliveryAddress {
  /** Locality/region hint only; the customer must add their door and street. */
  address?: string;
  city?: string;
  pin?: string;
  accuracy: number;
}

const POSITION_TIMEOUT = 15_000;
const LOOKUP_TIMEOUT = 10_000;
const MAX_ACCURACY = 1_000;
const MAX_RESPONSE_BYTES = 128 * 1024;

class LocationLookupError extends Error {}

const abortError = () => new DOMException('Location lookup was cancelled.', 'AbortError');
const lookupError = () => new LocationLookupError('We could not look up this location. Enter your address manually or try again.');

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

function currentPosition(signal?: AbortSignal): Promise<GeolocationPosition> {
  throwIfAborted(signal);
  if (typeof window === 'undefined' || !window.isSecureContext) {
    throw new LocationLookupError('Current location needs a secure connection. Use HTTPS or enter your address manually.');
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new LocationLookupError('Your browser cannot share your location. Enter your address manually.');
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => finish(abortError());
    const timer = window.setTimeout(() => finish(new LocationLookupError('Finding your location took too long. Try again or enter your address manually.')), POSITION_TIMEOUT);
    function finish(error?: Error, position?: GeolocationPosition) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error); else resolve(position!);
    }
    signal?.addEventListener('abort', onAbort, {once: true});
    if (signal?.aborted) {onAbort(); return;}
    try {
      navigator.geolocation.getCurrentPosition(
        position => finish(undefined, position),
        error => finish(new LocationLookupError(error.code === 1
          ? 'Location permission was denied. Allow location access in your browser or enter your address manually.'
          : error.code === 3
            ? 'Finding your location took too long. Try again or enter your address manually.'
            : 'Your current location is unavailable. Try again or enter your address manually.')),
        {enableHighAccuracy: true, timeout: POSITION_TIMEOUT, maximumAge: 0},
      );
    } catch {
      finish(new LocationLookupError('Your browser could not access your location. Enter your address manually.'));
    }
  });
}

function cleanText(value: unknown, maximum: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text && text.length <= maximum ? text : undefined;
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('application/json')) throw lookupError();
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) throw lookupError();
  let body: string;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
          void reader.cancel().catch(() => undefined);
          throw lookupError();
        }
        chunks.push(value);
      }
    } finally {reader.releaseLock();}
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength;}
    body = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } else {
    body = await response.text();
    if (new TextEncoder().encode(body).byteLength > MAX_RESPONSE_BYTES) throw lookupError();
  }
  return JSON.parse(body);
}

function addressFrom(value: unknown, accuracy: number): LocatedDeliveryAddress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw lookupError();
  const data = value as Record<string, unknown>;
  // Never silently use the provider's IP-location fallback for a delivery address.
  if (data.lookupSource !== 'coordinates' || typeof data.countryCode !== 'string') throw lookupError();
  if (data.countryCode.trim().toUpperCase() !== 'IN') {
    throw new LocationLookupError(WEST_BENGAL_ONLY_MESSAGE);
  }
  const locality = cleanText(data.locality, 200);
  const region = cleanText(data.principalSubdivision, 200);
  const regionCode = cleanText(data.principalSubdivisionCode, 20);
  if ((regionCode && regionCode.toUpperCase() !== 'IN-WB') || (region && region.toLowerCase() !== 'west bengal')) {
    throw new LocationLookupError(WEST_BENGAL_ONLY_MESSAGE);
  }
  const areaParts = [locality, region].filter((part, index, parts): part is string => !!part && parts.findIndex(other => other?.toLowerCase() === part.toLowerCase()) === index);
  const address = locality ? cleanText(areaParts.join(', '), 200) || locality : undefined;
  const city = cleanText(data.city, 100) || cleanText(data.locality, 100);
  const postcode = typeof data.postcode === 'string' ? data.postcode.trim() : '';
  const pin = /^[1-9][0-9]{5}$/.test(postcode) ? postcode : undefined;
  if (pin && !isWestBengalPin(pin)) throw new LocationLookupError(WEST_BENGAL_ONLY_MESSAGE);
  if (!address && !city && !pin) throw lookupError();
  return {...(address ? {address} : {}), ...(city ? {city} : {}), ...(pin ? {pin} : {}), accuracy};
}

// BigDataCloud's free endpoint must be called directly from this device, with a
// fresh permission-granted GPS fix. Do not add a server proxy, stored coordinates,
// arbitrary coordinate arguments, IP fallback, background watching, or analytics.
// https://www.bigdatacloud.com/docs/article/fair-use-policy-for-free-client-side-reverse-geocoding-api
export async function locateDeliveryAddress({signal}: {signal?: AbortSignal} = {}): Promise<LocatedDeliveryAddress> {
  const position = await currentPosition(signal);
  throwIfAborted(signal);
  if (!position?.coords) throw new LocationLookupError('Your browser returned an invalid location. Enter your address manually.');
  const {latitude, longitude, accuracy} = position.coords;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180 || !Number.isFinite(accuracy) || accuracy < 0) {
    throw new LocationLookupError('Your browser returned an invalid location. Enter your address manually.');
  }
  if (accuracy > MAX_ACCURACY) {
    throw new LocationLookupError('Your location is too approximate for a delivery address. Enable precise location and try again, or enter your address manually.');
  }
  const url = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('localityLanguage', 'en');
  const controller = new AbortController();
  let timer: ReturnType<typeof window.setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  let timedOut = false;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => {controller.abort(); reject(abortError());};
    signal?.addEventListener('abort', onAbort, {once: true});
    timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new LocationLookupError('Address lookup took too long. Try again or enter your address manually.'));
    }, LOOKUP_TIMEOUT);
  });
  try {
    throwIfAborted(signal);
    const lookup = (async () => {
      const response = await fetch(url.toString(), {
        signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: {Accept: 'application/json'},
      });
      const result = addressFrom(await readResponse(response), accuracy);
      throwIfAborted(signal);
      return result;
    })();
    return await Promise.race([lookup, cancelled]);
  } catch (cause) {
    throwIfAborted(signal);
    if (timedOut) throw new LocationLookupError('Address lookup took too long. Try again or enter your address manually.');
    if (cause instanceof LocationLookupError) throw cause;
    throw lookupError();
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}
