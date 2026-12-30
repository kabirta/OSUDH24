import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {X} from 'lucide-react';
import type {CatalogSearchResult} from '@/lib/catalog-search-types';
import type {Product} from '@/lib/types';
import {money} from '@/lib/product-display';
import './medicine-search.css';

export interface MedicineSearchProps {
  inputId: string;
  ariaLabel: string;
  className?: string;
  query: string;
  result: CatalogSearchResult | null;
  loading: boolean;
  error: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onOpen: (product: Product) => void;
}

type SearchOption = {id: string; kind: 'product'; product: Product}
  | {id: string; kind: 'suggestion'; value: string};

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');

export function MedicineSearch({inputId, ariaLabel, className = '', query, result, loading, error, onChange, onSubmit, onOpen}: MedicineSearchProps) {
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState('');
  const listId = `${inputId}-results`;
  const popupVisible = open && query.trim().length >= 2;
  const currentResult = !loading && !error && result && normalized(result.query) === normalized(query) ? result : null;
  const products = currentResult?.products.slice(0, 5) || [];
  const suggestions = currentResult ? [...new Set(currentResult.suggestions.map(value => value.trim()))]
    .filter(value => value && normalized(value) !== normalized(query)).slice(0, 3) : [];
  const options: SearchOption[] = [
    ...products.map(product => ({id: `${inputId}-product-${product.id}`, kind: 'product' as const, product})),
    ...suggestions.map((value, index) => ({id: `${inputId}-suggestion-${index}`, kind: 'suggestion' as const, value})),
  ];
  const activeIndex = options.findIndex(option => option.id === activeId);
  const activeOption = activeIndex < 0 ? null : options[activeIndex];

  function close() {
    setOpen(false);
    setActiveId('');
  }

  function showResults() {
    close();
    onSubmit();
  }

  function choose(option: SearchOption) {
    close();
    if (option.kind === 'product') onOpen(option.product);
    else {
      onChange(option.value);
      onSubmit();
    }
  }

  useEffect(() => {
    setActiveId('');
  }, [query, result, loading, error]);

  useEffect(() => {
    if (!popupVisible) return;
    const outside = (event: PointerEvent) => {
      if (!form.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [popupVisible]);

  useEffect(() => {
    if (popupVisible && activeId) document.getElementById(activeId)?.scrollIntoView({block: 'nearest'});
  }, [activeId, popupVisible]);

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (query.trim().length < 2) return;
      event.preventDefault();
      setOpen(true);
      if (!options.length) return;
      const next = event.key === 'ArrowDown'
        ? activeIndex < 0 ? 0 : (activeIndex + 1) % options.length
        : activeIndex < 0 ? options.length - 1 : (activeIndex - 1 + options.length) % options.length;
      setActiveId(options[next].id);
    } else if (event.key === 'Enter' && popupVisible && activeOption) {
      event.preventDefault();
      choose(activeOption);
    }
  }

  const status = loading ? 'Searching…' : error || (!currentResult ? 'Results will appear here.'
    : products.length === 0 ? 'No matching products.' : '');

  return <form ref={form} className={`medicine-search ${className}`} role="search" data-open={popupVisible}
    onSubmit={event => {event.preventDefault(); showResults();}}
    onBlur={event => {if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();}}
    onKeyDown={event => {
      if (event.key === 'Escape' && popupVisible && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); close();
      }
    }}>
    <div className="medicine-search-field">
      <label htmlFor={inputId}>Search</label>
      <input ref={input} id={inputId} type="search" role="combobox" aria-label={ariaLabel}
        aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={popupVisible}
        aria-controls={popupVisible ? listId : undefined}
        aria-activedescendant={popupVisible ? activeOption?.id : undefined}
        placeholder="Name, brand or composition" autoComplete="off" maxLength={120} value={query}
        onChange={event => {setActiveId(''); setOpen(true); onChange(event.target.value);}}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={navigate} />
      {query && <button type="button" className="medicine-search-clear" aria-label="Clear search" onClick={() => {
        onChange(''); close(); input.current?.focus();
      }}><X size={18} /></button>}
    </div>
    {popupVisible && <div className="medicine-search-dropdown">
      {status && <p className="medicine-search-status" role={error && !loading ? 'alert' : 'status'}>{status}</p>}
      <div id={listId} className="medicine-search-options" role="listbox" aria-label="Search suggestions" aria-busy={loading}>
        {products.length > 0 && <div role="group" aria-label="Products">
          {options.filter((option): option is Extract<SearchOption, {kind: 'product'}> => option.kind === 'product').map(option =>
            <button type="button" role="option" id={option.id} key={option.id} tabIndex={-1} aria-selected={activeId === option.id}
              className="medicine-search-option" onMouseDown={event => event.preventDefault()}
              onMouseEnter={() => setActiveId(option.id)} onClick={() => choose(option)}>
              <span className="medicine-search-product"><span>{option.product.name}</span><small>{option.product.size}</small></span>
              <span className="medicine-search-price">{money(option.product.price)}</span>
            </button>)}
        </div>}
        {suggestions.length > 0 && <div className="medicine-search-spelling" role="group" aria-label="Suggested searches">
          <p aria-hidden="true">Suggested searches</p>
          {options.filter((option): option is Extract<SearchOption, {kind: 'suggestion'}> => option.kind === 'suggestion').map(option =>
            <button type="button" role="option" id={option.id} key={option.id} tabIndex={-1} aria-selected={activeId === option.id}
              className="medicine-search-option medicine-search-suggestion" onMouseDown={event => event.preventDefault()}
              onMouseEnter={() => setActiveId(option.id)} onClick={() => choose(option)}>{option.value}</button>)}
        </div>}
      </div>
      <button type="button" className="medicine-search-all" onClick={showResults}>View all results</button>
    </div>}
  </form>;
}
