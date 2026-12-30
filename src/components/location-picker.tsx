import {useId, useLayoutEffect, useRef, useState, type FormEvent} from 'react';
import {useIsPresent} from 'framer-motion';
import {Check, LoaderCircle, MapPin} from 'lucide-react';
import {locateDeliveryAddress} from '@/lib/current-location';
import {deliveryEligibility, WEST_BENGAL_ONLY_MESSAGE} from '../../shared/delivery-region.mjs';

interface Props {
  initialPin: string;
  busy: boolean;
  onSave: (pin: string) => Promise<boolean>;
  onSaved: () => void;
  active?: boolean;
}

interface LookupResult {
  message: string;
  area: string;
  approximate: boolean;
}

export function LocationPicker({initialPin, busy, onSave, onSaved, active = true}: Props) {
  const inputId = useId();
  const [pin, setPin] = useState(initialPin);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [result, setResult] = useState<LookupResult | null>(null);
  const mounted = useRef(true);
  const lookupVersion = useRef(0);
  const lookup = useRef<{controller: AbortController; version: number} | null>(null);
  const save = useRef<{pin: string} | null>(null);
  const present = useIsPresent();
  const enabled = active && present;
  const boundary = useRef({enabled, generation: 0});
  // AnimatePresence keeps an exiting modal mounted. Invalidate callbacks as soon
  // as presence changes, including if that exit is cancelled before cleanup.
  if (boundary.current.enabled !== enabled) {
    boundary.current = {enabled, generation: boundary.current.generation + 1};
  }
  const eligibility = deliveryEligibility(pin);
  const disabled = busy || saving || !enabled;

  const isCurrent = (generation: number) => mounted.current
    && boundary.current.enabled && boundary.current.generation === generation;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      lookupVersion.current += 1;
      lookup.current?.controller.abort();
      lookup.current = null;
      save.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!enabled) cancelLookup();
  }, [enabled]);

  function cancelLookup() {
    lookupVersion.current += 1;
    lookup.current?.controller.abort();
    lookup.current = null;
    if (mounted.current) {
      setLocating(false);
      setLookupError('');
      setResult(null);
    }
  }

  function editPin(value: string) {
    if (save.current || busy || !boundary.current.enabled) return;
    // Manual entry takes priority over a pending GPS fix.
    cancelLookup();
    setSaveError('');
    setPin(value.replace(/\D/g, '').slice(0, 6));
  }

  async function useCurrentLocation() {
    if (lookup.current || save.current || busy || !boundary.current.enabled) return;
    const generation = boundary.current.generation;
    const operation = {controller: new AbortController(), version: ++lookupVersion.current};
    lookup.current = operation;
    const current = () => isCurrent(generation)
      && lookup.current === operation && lookupVersion.current === operation.version
      && !operation.controller.signal.aborted;
    setLocating(true);
    setLookupError('');
    setSaveError('');
    setResult(null);
    try {
      const found = await locateDeliveryAddress({signal: operation.controller.signal});
      if (!current()) return;
      const detectedPin = found.pin?.trim();
      if (detectedPin && !deliveryEligibility(detectedPin).available) {
        setLookupError(`${WEST_BENGAL_ONLY_MESSAGE} Your PIN has not been changed.`);
        return;
      }
      if (detectedPin) setPin(detectedPin);
      setResult({
        message: detectedPin
          ? `PIN ${detectedPin} found. Review it, then save.`
          : 'PIN not found. Enter it manually.',
        area: [...new Set([found.address?.trim(), found.city?.trim()].filter(Boolean))].join(', '),
        approximate: found.accuracy > 200,
      });
    } catch (cause) {
      if (!current()) return;
      const message = cause instanceof Error
        ? cause.message
        : 'We could not find your location. Enter a PIN manually or try again.';
      setLookupError(`${message} Your PIN has not been changed.`);
    } finally {
      if (lookup.current === operation) {
        lookup.current = null;
        if (mounted.current) setLocating(false);
      }
    }
  }

  async function savePin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lookup.current || save.current || busy || !boundary.current.enabled || !eligibility.available) return;
    const generation = boundary.current.generation;
    const operation = {pin};
    save.current = operation;
    setSaving(true);
    setSaveError('');
    try {
      const saved = await onSave(operation.pin);
      if (!isCurrent(generation) || save.current !== operation) return;
      if (saved) onSaved();
      else setSaveError('We could not save this PIN. Please try again.');
    } catch {
      if (isCurrent(generation) && save.current === operation) {
        setSaveError('We could not save this PIN. Please try again.');
      }
    } finally {
      if (save.current === operation) {
        save.current = null;
        if (mounted.current) setSaving(false);
      }
    }
  }

  return (
    <div className="location-picker">
      <h2>Delivery PIN</h2>
      <p>West Bengal only.</p>
      <div className="address-locator">
        <div className="address-locator-actions">
          <button
            type="button"
            className="address-locate-button"
            disabled={disabled || locating}
            onClick={() => void useCurrentLocation()}
          >
            {locating ? <LoaderCircle size={16} className="address-locate-spinner" /> : <MapPin size={16} />}
            {locating ? 'Finding your PIN…' : 'Use current location'}
          </button>
          {locating && <button type="button" className="address-locate-cancel" onClick={cancelLookup}>Cancel</button>}
        </div>
        <details className="location-privacy">
          <summary>Shares location &amp; IP with BigDataCloud</summary>
          <p>
            With your permission, BigDataCloud uses your GPS coordinates and IP address
            to find your area and improve its location data. You can enter your PIN manually instead.
          </p>
          <a className="address-location-provider" href="https://www.bigdatacloud.com/docs/free-api/free-reverse-geocode-to-city-api" target="_blank" rel="noopener noreferrer">About BigDataCloud</a>
        </details>
        {locating && <p className="address-location-status" role="status">Allow location access in your browser.</p>}
        {lookupError && <p className="address-location-error" role="alert">{lookupError}</p>}
        {result && <div className="address-location-result" role="status">
          <p><Check size={15} /><span>{result.message}</span></p>
          {result.area && <p className="address-detected-area"><MapPin size={14} /><span className="min-w-0 break-words">Detected area: {result.area}</span></p>}
          {result.approximate && <p>Approximate location. Please check the area and PIN.</p>}
        </div>}
      </div>
      <div className="location-divider" aria-hidden="true">or</div>
      <form onSubmit={event => void savePin(event)} aria-busy={saving}>
        <label htmlFor={inputId}>PIN code</label>
        <input
          id={inputId}
          required
          pattern="[0-9]{6}"
          maxLength={6}
          inputMode="numeric"
          autoComplete="postal-code"
          aria-label="Delivery PIN code"
          placeholder="6-digit PIN"
          value={pin}
          disabled={disabled}
          onChange={event => editPin(event.target.value)}
          aria-describedby={pin.length === 6 ? 'location-delivery-status' : undefined}
          aria-invalid={pin.length === 6 ? !eligibility.available : undefined}
        />
        {pin.length === 6 && <p
          id="location-delivery-status"
          role="status"
          aria-live="polite"
          className={`text-sm font-medium ${eligibility.available ? 'text-[#0f8d45]' : 'text-red-600'}`}
        >{eligibility.available ? 'This PIN is available.' : eligibility.message}</p>}
        {saveError && <p className="text-sm text-red-600" role="alert">{saveError}</p>}
        <button type="submit" className="primary w-full" disabled={disabled || locating || !eligibility.available}>
          {saving ? 'Saving…' : 'Save PIN'}
        </button>
      </form>
      <p className="location-demo-note">Demo checkout · No deliveries</p>
    </div>
  );
}
