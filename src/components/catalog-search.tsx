import {useId, useState} from 'react';
import {ArrowRight, Building2, LoaderCircle, Search, X} from 'lucide-react';
import type {CatalogBrand, CatalogSearchResult} from '../lib/catalog-search-types';
import './catalog-search.css';

interface BrandDirectoryProps {
  brands: CatalogBrand[];
  loading: boolean;
  error: string;
  selected: string;
  onSelect: (brand: string) => void;
  onRetry: () => void;
}

const letters = ['All', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];
const folded = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en-US');
const firstLetter = (name: string) => /^[A-Z]$/.test(folded(name).charAt(0).toUpperCase()) ? folded(name).charAt(0).toUpperCase() : '#';

export function BrandDirectory({brands, loading, error, selected, onSelect, onRetry}: BrandDirectoryProps) {
  const [letter, setLetter] = useState('All');
  const [query, setQuery] = useState('');
  const inputId = useId();
  const normalized = folded(query.trim());
  const visible = brands.filter(brand => (letter === 'All' || firstLetter(brand.name) === letter)
    && folded(brand.name).includes(normalized));
  const availableLetters = new Set(brands.map(brand => firstLetter(brand.name)));

  return (
    <section className="catalog-brands" aria-label="Brand directory">
      <div className="catalog-brands-heading">
        <div><span className="catalog-eyebrow">BROWSE BY BRAND</span><h3><Building2 size={19} />Brand directory</h3></div>
        <button type="button" className={`catalog-brand-reset ${!selected ? 'selected' : ''}`} onClick={() => onSelect('')} aria-pressed={!selected}>All brands</button>
      </div>
      <p>Explore brands from the current product catalog.</p>
      {selected && <div className="catalog-selected-brand"><span>Selected brand: <strong>{selected}</strong></span><button type="button" onClick={() => onSelect('')} aria-label="Clear brand filter"><X size={15} /></button></div>}
      {loading ? <p className="catalog-search-status" role="status"><LoaderCircle size={16} className="catalog-search-spinner" />Loading brands…</p>
        : error ? <div className="catalog-search-error" role="alert"><p>{error}</p><button type="button" onClick={onRetry}>Try again</button></div>
          : brands.length === 0 ? <p className="catalog-brand-empty" role="status">Brands will appear here when brand details are added to the catalog.</p>
            : <>
              <label className="catalog-brand-search" htmlFor={inputId}><Search size={16} /><input id={inputId} type="search" aria-label="Find a brand" value={query} maxLength={120} placeholder="Find a brand" autoComplete="off" onChange={event => setQuery(event.target.value)} /></label>
              <div className="catalog-brand-letters" role="group" aria-label="Filter brands by first letter">
                {letters.map(value => <button key={value} type="button" aria-pressed={letter === value} disabled={value !== 'All' && !availableLetters.has(value)} onClick={() => setLetter(value)}>{value}</button>)}
              </div>
              <div className="catalog-brand-list">
                {visible.map(brand => <button key={brand.name} type="button" className={selected === brand.name ? 'selected' : ''} aria-pressed={selected === brand.name} onClick={() => onSelect(brand.name)}><span>{brand.name}</span><small>{brand.count} {brand.count === 1 ? 'product' : 'products'}</small><ArrowRight size={15} /></button>)}
              </div>
              {visible.length === 0 && <p className="catalog-brand-empty" role="status">No brands match this filter. Try another letter or brand name.</p>}
            </>}
    </section>
  );
}

interface SearchFeedbackProps {
  query: string;
  result: CatalogSearchResult | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onSuggestion: (query: string) => void;
}

export function SearchFeedback({query, result, loading, error, onRetry, onSuggestion}: SearchFeedbackProps) {
  if (error) return <div className="catalog-search-error" role="alert"><p>{error}</p><button type="button" onClick={onRetry}>Try again</button></div>;
  if (loading) return <p className="catalog-search-status" role="status"><LoaderCircle size={16} className="catalog-search-spinner" />{query.trim() ? 'Finding matching products…' : 'Loading products…'}</p>;
  if (!result) return null;
  const suggestions = result.suggestions.filter(value => value.trim().toLocaleLowerCase('en-US') !== query.trim().toLocaleLowerCase('en-US'));
  return (
    <div className="catalog-search-feedback">
      <p role="status" aria-live="polite">{query.trim() ? <>{result.total} {result.total === 1 ? 'match' : 'matches'} for <strong>“{query.trim()}”</strong></> : <>{result.total} {result.total === 1 ? 'product' : 'products'}</>}</p>
      {query.trim() && <p className="catalog-search-hint">Matching products may include spelling variations. Check the composition and strength before choosing a medicine.</p>}
      {query.trim() && suggestions.length > 0 && <div className="catalog-search-suggestions" role="group" aria-label="Suggested catalog searches"><span>Explore:</span>{suggestions.map(suggestion => <button type="button" key={suggestion} onClick={() => onSuggestion(suggestion)}>{suggestion}</button>)}</div>}
    </div>
  );
}

export function SearchPagination({loading, hasMore, onLoadMore}: {loading: boolean; hasMore: boolean; onLoadMore: () => void}) {
  if (!hasMore) return null;
  return <div className="catalog-search-pagination"><button type="button" className="primary" disabled={loading} onClick={onLoadMore}>{loading ? 'Loading more…' : 'Load more products'}{loading ? <LoaderCircle size={16} className="catalog-search-spinner" /> : <ArrowRight size={16} />}</button></div>;
}
