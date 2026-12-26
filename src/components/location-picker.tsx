import {useLayoutEffect, useRef, useState, type FormEvent} from 'react';
import {useIsPresent} from 'framer-motion';
import {ArrowRight, Check, LocateFixed, LoaderCircle, MapPin} from 'lucide-react';
import {locateDeliveryAddress} from '@/lib/current-location';
import {deliveryEligibility, WEST_BENGAL_ONLY_MESSAGE} from '../../shared/delivery-region.mjs';

const SAMPLE_WB_PINS = [
  {pin: '700001', label: 'Kolkata'},
  {pin: '711101', label: 'Howrah'},
  {pin: '734001', label: 'Siliguri'},
  {pin: '713201', label: 'Durgapur'},
] as const;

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
    // Manual entry and example selection take priority over a pending GPS fix.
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
          ? `PIN ${detectedPin} added. Review it below, then select Check & save PIN to confirm.`
          : 'We found your area but could not confirm a PIN. Your PIN has not changed. Enter it manually or choose a PIN below.',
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
      <MapPin className="modal-icon" />
      <h2>Where should care reach you?</h2>
      <p>
        Demo checkout accepts 1,131 verified West Bengal PIN codes. Use your current
        location or enter a 6-digit PIN below to check availability. No delivery takes place.
      </p>
      <div className="address-locator">
        <div className="address-locator-heading"><LocateFixed size={18} /><b>Find your delivery PIN</b></div>
        <p>
          With your permission, your current location and IP are sent to BigDataCloud
          to find your area and improve its location data. You can also enter your PIN manually.
        </p>
        <div className="address-locator-actions">
          <button
            type="button"
            className="address-locate-button"
            disabled={disabled || locating}
            onClick={() => void useCurrentLocation()}
          >
            {locating ? <LoaderCircle size={16} className="address-locate-spinner" /> : <LocateFixed size={16} />}
            {locating ? 'Finding your PIN…' : 'Use current location'}
          </button>
          {locating && <button type="button" className="address-locate-cancel" onClick={cancelLookup}>Cancel</button>}
        </div>
        {locating && <p className="address-location-status" role="status">Allow location access if your browser asks. You can cancel or enter a PIN manually.</p>}
        {lookupError && <p className="address-location-error" role="alert">{lookupError}</p>}
        {result && <div className="address-location-result" role="status">
          <p><Check size={15} /><span>{result.message}</span></p>
          {result.area && <p className="address-detected-area"><MapPin size={14} /><span className="min-w-0 break-words">Detected area: {result.area}</span></p>}
          {result.approximate && <p>This location is approximate. Check the detected area and PIN carefully.</p>}
        </div>}
        <a className="address-location-provider" href="https://www.bigdatacloud.com/docs/free-api/free-reverse-geocode-to-city-api" target="_blank" rel="noopener noreferrer">Location lookup by BigDataCloud</a>
      </div>
      <div className="flex flex-wrap gap-2 mb-4">
        {SAMPLE_WB_PINS.map(item => (
          <button
            key={item.pin}
            type="button"
            disabled={disabled}
            onClick={() => editPin(item.pin)}
            className="rounded-lg border border-slate-200 bg-slate-50 hover:border-[#1E4FA8] hover:text-[#1E4FA8] px-3 py-1.5 text-xs font-semibold text-slate-700 transition"
          >{item.pin} · {item.label}</button>
        ))}
      </div>
      <form onSubmit={event => void savePin(event)} aria-busy={saving}>
        <input
          required
          pattern="[0-9]{6}"
          maxLength={6}
          inputMode="numeric"
          autoComplete="postal-code"
          aria-label="Delivery PIN code"
          placeholder="Enter 6-digit West Bengal PIN code"
          value={pin}
          disabled={disabled}
          onChange={event => editPin(event.target.value)}
          aria-describedby="location-delivery-status"
          aria-invalid={pin.length === 6 ? !eligibility.available : undefined}
        />
        <p
          id="location-delivery-status"
          role="status"
          aria-live="polite"
          className={`text-sm font-medium ${pin.length === 6 ? eligibility.available ? 'text-[#0F8C4A]' : 'text-red-600' : 'text-slate-500'}`}
        >{eligibility.message}</p>
        {saveError && <p className="text-sm text-red-600" role="alert">{saveError}</p>}
        <button type="submit" className="primary w-full" disabled={disabled || locating || !eligibility.available}>
          {saving ? 'Saving PIN…' : 'Check & save PIN'} <ArrowRight size={17} />
        </button>
      </form>
    </div>
  );
}
