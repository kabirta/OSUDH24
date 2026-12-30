import type {Product} from './types';

const inr = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2});
export const money = (amount: number | null) => amount === null ? 'Price unavailable' : inr.format(amount);
export const cents = (amount: number) => Math.round(amount * 100);
export const roundedMoney = (amount: number) => cents(amount) / 100;

export function productPricing(product: Product) {
  if (product.price === null || product.old === null) return {priceUnavailable: true, mrpOnly: false, savings: 0, discountPct: 0};
  const mrpOnly = product.source?.priceKind === 'mrp' && product.source.mrp !== null
    && cents(product.price) === cents(product.source.mrp) && cents(product.old) === cents(product.source.mrp);
  const savings = mrpOnly ? 0 : Math.max(0, cents(product.old) - cents(product.price)) / 100;
  return {priceUnavailable: false, mrpOnly, savings, discountPct: savings > 0 && product.old > 0 ? Math.round(savings / product.old * 100) : 0};
}

export function sourceCapture(product: Product) {
  const source = product.source;
  if (!source) return '';
  const date = new Date(source.checkedAt);
  const captured = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN', {day: 'numeric', month: 'short', year: 'numeric'});
  return [source.city, source.pincode, captured].filter(Boolean).join(' · ');
}
