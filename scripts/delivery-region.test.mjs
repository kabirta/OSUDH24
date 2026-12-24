import assert from 'node:assert/strict';
import test from 'node:test';
import snapshot from '../shared/west-bengal-pins.json' with { type: 'json' };
import {deliveryEligibility, isWestBengalPin, WEST_BENGAL_ONLY_MESSAGE} from '../shared/delivery-region.mjs';

test('the postal snapshot contains unique, sorted, six-digit West Bengal PINs', () => {
  assert.ok(snapshot.pins.length > 1000, 'a complete statewide directory is required');
  assert.equal(snapshot.pinCount, snapshot.pins.length);
  assert.deepEqual(snapshot.pins, [...new Set(snapshot.pins)].sort());
  for (const pin of snapshot.pins) {
    assert.match(pin, /^[1-9][0-9]{5}$/);
    assert.equal(isWestBengalPin(pin), true);
    assert.equal(deliveryEligibility(pin).available, true);
    assert.equal(/^737|^744/.test(pin), false, 'nearby states and territories are not West Bengal');
  }
});

test('coverage includes Kolkata, South Bengal and North Bengal without optional area labels', () => {
  for (const pin of ['700001', '700002', '700091', '711101', '711331', '712101', '713101', '721101', '721638', '722101', '722176', '723101', '723134', '731101', '731213', '732101', '733101', '734101', '735101', '736101', '741101', '742101', '743145']) {
    assert.equal(isWestBengalPin(pin), true, `${pin} must be available`);
    assert.match(deliveryEligibility(pin).message, /West Bengal/);
  }
});

test('other states, same-circle exceptions and unallocated PINs cannot become eligible', () => {
  for (const pin of ['110001', '272153', '272154', '737101', '737102', '744101', '744201', '751001', '781001', '800001', '834001', '900099', '700000', '700999', '743999']) {
    assert.equal(isWestBengalPin(pin), false, `${pin} must be unavailable`);
    assert.deepEqual(deliveryEligibility(pin), {available: false, message: WEST_BENGAL_ONLY_MESSAGE});
  }
});

test('malformed values cannot bypass exact PIN membership', () => {
  for (const pin of [undefined, null, 700001, {}, '', '70000', '7000010', '000001', ' 700001', '700001 ', '700001\n', '700001 OR 1=1', '৭০০০০১']) {
    assert.equal(isWestBengalPin(pin), false);
    const result = deliveryEligibility(pin);
    assert.equal(result.available, false);
    assert.match(result.message, /valid six-digit West Bengal PIN/);
  }
});
