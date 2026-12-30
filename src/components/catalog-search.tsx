import {useEffect, useId, useRef} from 'react';
import {LoaderCircle, X} from 'lucide-react';
import type {CatalogBrand, CatalogSearchResult} from '../lib/catalog-search-types';
import './catalog-search.css';

interface BrandDirectoryProps {
  brands: CatalogBrand[];
  total: number;
  loading: boolean;
  error: string;
  selected: string;
  query: string;
  hasMore: boolean;
  onQuery: (query: string) => void;
  onSelect: (brand: string) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}

export function BrandDirectory({brands, total, loading, error, selected, query, hasMore, onQuery, onSelect, onRetry, onLoadMore}: BrandDirectoryProps) {
  const inputId = useId();
  const directory = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (selected && directory.current) directory.current.open = true;
  }, [selected]);
  return (
    <details ref={directory} id="brand-directory" className="catalog-brands" aria-label="Brand directory">
      <summary className="catalog-brands-heading">Browse brands</summary>
      <button type="button" className={`catalog-brand-reset ${!selected ? 'selected' : ''}`} onClick={() => onSelect('')} aria-pressed={!selected}>All brands</button>
      {selected && <div className="catalog-selected-brand"><span>Selected brand: <strong>{selected}</strong></span><button type="button" onClick={() => onSelect('')} aria-label="Clear brand filter"><X size={15} /></button></div>}
      <label className="catalog-brand-search" htmlFor={inputId}><span>Find a brand</span><input id={inputId} type="search" aria-label="Find a brand" value={query} maxLength={120} autoComplete="off" onChange={event => onQuery(event.target.value)} /></label>
      {loading && <p className="catalog-search-status" role="status"><LoaderCircle size={16} className="catalog-search-spinner" />Loading brands…</p>}
      {error && <div className="catalog-search-error" role="alert"><p>{error}</p><button type="button" onClick={onRetry}>Try again</button></div>}
      {brands.length > 0 && <>
        <p className="catalog-brand-count" role="status">Showing {brands.length.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')} brands</p>
        <div className="catalog-brand-list" role="region" aria-label="Brand results" tabIndex={0}>
          {brands.map(brand => <button key={brand.name} type="button" className={selected === brand.name ? 'selected' : ''} aria-pressed={selected === brand.name} onClick={() => onSelect(brand.name)}><span>{brand.name}</span><small>{brand.count} {brand.count === 1 ? 'product' : 'products'}</small></button>)}
        </div>
      </>}
      {!loading && !error && brands.length === 0 && <p className="catalog-brand-empty" role="status">{query.trim() ? 'No brands match this search.' : 'Brands will appear here when brand details are added to the catalog.'}</p>}
      {hasMore && <div className="catalog-brand-pagination"><button type="button" disabled={loading} onClick={onLoadMore}>{loading ? 'Loading…' : 'Load more brands'}</button></div>}
    </details>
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
  return <div className="catalog-search-pagination"><button type="button" className="primary" disabled={loading} onClick={onLoadMore}>{loading ? 'Loading more…' : 'Load more products'}{loading && <LoaderCircle size={16} className="catalog-search-spinner" />}</button></div>;
}
