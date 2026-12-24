import westBengalPins from './west-bengal-pins.json' with { type: 'json' };

const allowedPins = new Set(westBengalPins.pins);
const validPin = pin => typeof pin === 'string' && pin.length === 6 && /^[1-9][0-9]{5}$/.test(pin);

export const WEST_BENGAL_ONLY_MESSAGE = 'Delivery is currently unavailable in your location. We only deliver within West Bengal.';

export function isWestBengalPin(pin) {
  return validPin(pin) && allowedPins.has(pin);
}

export function deliveryEligibility(pin) {
  if (!validPin(pin)) {
    return {available: false, message: 'Enter a valid six-digit West Bengal PIN code to check delivery availability.'};
  }
  return isWestBengalPin(pin)
    ? {available: true, message: `Delivery is available to PIN ${pin}, West Bengal.`}
    : {available: false, message: WEST_BENGAL_ONLY_MESSAGE};
}
