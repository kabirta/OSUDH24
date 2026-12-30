import {useEffect, useId, useState, type ReactNode} from 'react';
import {SlidersHorizontal} from 'lucide-react';

export type MedicineSort = 'relevance' | 'price-asc' | 'price-desc' | 'name-asc' | 'discount-desc';

interface Props {
  categories: readonly {name: string; short: string}[];
  category: string;
  onCategory: (value: string) => void;
  minPrice?: number;
  maxPrice?: number;
  onPrice: (minimum?: number, maximum?: number) => void;
  availability: 'all' | 'orderable';
  onAvailability: (value: 'all' | 'orderable') => void;
  searching: boolean;
  onClearSearch: () => void;
  onReset: () => void;
  activeCount: number;
  brands: ReactNode;
  open: boolean;
  onOpenChange: (value: boolean) => void;
}

export function MedicineFilters(props: Props) {
  const id = useId();
  const [minimum, setMinimum] = useState('');
  const [maximum, setMaximum] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setMinimum(props.minPrice === undefined ? '' : String(props.minPrice));
    setMaximum(props.maxPrice === undefined ? '' : String(props.maxPrice));
    setError('');
  }, [props.minPrice, props.maxPrice, props.searching]);

  return <aside className={`medicine-filters ${props.open ? 'is-open' : ''}`} aria-label="Product filters">
    <button type="button" className="medicine-filter-toggle" aria-expanded={props.open} aria-controls={id} onClick={() => props.onOpenChange(!props.open)}>
      <SlidersHorizontal size={17} />All filters{props.activeCount > 0 && <span>{props.activeCount}</span>}
    </button>
    <div className="medicine-filter-body" id={id}>
      <div className="medicine-filter-heading"><h3>Filters</h3><button type="button" onClick={props.onReset}>Clear all</button></div>
      <fieldset className="medicine-filter-group">
        <legend>Category</legend>
        {[{name: 'All', short: 'All products'}, ...props.categories].map(category => <label key={category.name} className="medicine-filter-choice">
          <input type="radio" name={`${id}-category`} value={category.name} checked={props.category === category.name} onChange={() => props.onCategory(category.name)} />
          <span>{category.short}</span>
        </label>)}
      </fieldset>
      <div className="medicine-filter-group medicine-filter-brands">{props.brands}</div>
      {props.searching && <p className="medicine-filter-note">Price and availability filters work while browsing. <button type="button" onClick={props.onClearSearch}>Clear search</button></p>}
      <form className="medicine-price-form" onSubmit={event => {
        event.preventDefault();
        if (props.searching) return;
        const low = minimum.trim() === '' ? undefined : Number(minimum);
        const high = maximum.trim() === '' ? undefined : Number(maximum);
        if ([low, high].some(value => value !== undefined && (!Number.isFinite(value) || value < 0 || value > 10_000_000 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6))) {
          setError('Enter a valid price with up to two decimal places.'); return;
        }
        if (low !== undefined && high !== undefined && low > high) {setError('Minimum price must be less than maximum price.'); return;}
        setError(''); props.onPrice(low, high);
      }}>
        <fieldset className="medicine-filter-group" disabled={props.searching}>
          <legend>Price range</legend>
          <div className="medicine-price-inputs">
            <label>Min ₹<input type="number" min="0" max="10000000" step="0.01" inputMode="decimal" value={minimum} onChange={event => setMinimum(event.target.value)} /></label>
            <label>Max ₹<input type="number" min="0" max="10000000" step="0.01" inputMode="decimal" value={maximum} onChange={event => setMaximum(event.target.value)} /></label>
          </div>
          {error && <p className="medicine-filter-error" role="alert">{error}</p>}
          <button type="submit" className="medicine-apply-price">Apply price</button>
        </fieldset>
      </form>
      <fieldset className="medicine-filter-group" disabled={props.searching}>
        <legend>Availability</legend>
        <label className="medicine-filter-choice"><input type="checkbox" checked={props.availability === 'orderable'} onChange={event => props.onAvailability(event.target.checked ? 'orderable' : 'all')} /><span>Available to order</span></label>
      </fieldset>
    </div>
  </aside>;
}
