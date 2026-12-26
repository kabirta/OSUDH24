import {useCallback, useEffect, useRef, useState} from 'react';
import type {Product} from './types';
import type {CatalogBrand, CatalogSearchInput, CatalogSearchResult} from './catalog-search-types';

const PAGE_SIZE = 20;
const MAX_OFFSET = 1000;
const REQUEST_TIMEOUT = 12_000;
const SEARCH_ERROR = 'Search is temporarily unavailable. You can still browse products and brands.';
const BRANDS_ERROR = 'Brands could not be loaded. Please try again.';

class CatalogRequestError extends Error {
  constructor(readonly status: number) {super('Catalog request failed.');}
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const whole = (value: unknown, maximum: number) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= maximum;
const string = (value: unknown, maximum: number): value is string => typeof value === 'string' && value.length <= maximum && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);

function productFrom(value: unknown): Product {
  if (!object(value) || !whole(value.id, Number.MAX_SAFE_INTEGER) || value.id === 0 || !whole(value.price, 10_000_000) || !whole(value.old, 10_000_000)) throw new Error('Invalid product.');
  for (const key of ['name', 'type', 'size', 'color', 'label', 'sub']) if (!string(value[key], 1000)) throw new Error('Invalid product.');
  if (!String(value.name).trim()) throw new Error('Invalid product.');
  const product = Object.fromEntries(['id', 'name', 'type', 'size', 'price', 'old', 'color', 'label', 'sub'].map(key => [key, value[key]])) as unknown as Product;
  const metadata: Record<string, unknown> = {};
  for (const key of ['brand', 'manufacturer']) {
    if (value[key] === undefined) continue;
    if (!string(value[key], 160)) throw new Error('Invalid product metadata.');
    metadata[key] = value[key];
  }
  for (const key of ['composition', 'aliases']) {
    if (value[key] === undefined) continue;
    if (!Array.isArray(value[key]) || value[key].length > 20 || !value[key].every(item => string(item, 120))) throw new Error('Invalid product metadata.');
    metadata[key] = value[key];
  }
  return {...product, ...metadata};
}

function searchFrom(value: unknown, offset: number): CatalogSearchResult {
  if (!object(value) || !Array.isArray(value.products) || value.products.length > 50 || !whole(value.total, Number.MAX_SAFE_INTEGER)
    || !string(value.query, 120) || !['elasticsearch', 'catalog'].includes(String(value.engine))
    || !whole(value.limit, 50) || value.limit === 0 || value.offset !== offset
    || !Array.isArray(value.suggestions) || value.suggestions.length > 10 || !value.suggestions.every(item => string(item, 1000))) throw new Error('Invalid search response.');
  const products = value.products.map(productFrom);
  if (new Set(products.map(product => product.id)).size !== products.length || products.length > Number(value.limit) || Number(value.total) < products.length) throw new Error('Invalid search response.');
  return {
    products, total: Number(value.total), query: value.query, engine: value.engine as CatalogSearchResult['engine'],
    suggestions: [...new Set((value.suggestions as string[]).map(suggestion => suggestion.trim()))].filter(suggestion => suggestion.length > 0 && suggestion.length <= 120), limit: Number(value.limit), offset,
  };
}

function brandsFrom(value: unknown): CatalogBrand[] {
  if (!object(value) || !Array.isArray(value.brands) || value.brands.length > 2000) throw new Error('Invalid brand response.');
  const seen = new Set<string>();
  return value.brands.map(item => {
    if (!object(item) || !string(item.name, 120) || !item.name.trim() || !whole(item.count, Number.MAX_SAFE_INTEGER) || item.count === 0) throw new Error('Invalid brand.');
    const name = item.name.trim();
    const key = name.toLocaleLowerCase('en-US');
    if (seen.has(key)) throw new Error('Duplicate brand.');
    seen.add(key);
    return {name, count: Number(item.count)};
  }).sort((a, b) => a.name.localeCompare(b.name));
}

async function catalogJson(path: string, signal: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {controller.abort(); reject(new DOMException('Cancelled.', 'AbortError'));};
    signal.addEventListener('abort', cancel, {once: true});
    timer = setTimeout(() => {controller.abort(); reject(new Error('Catalog request timed out.'));}, REQUEST_TIMEOUT);
  });
  try {
    if (signal.aborted) throw new DOMException('Cancelled.', 'AbortError');
    return await Promise.race([
      (async () => {
        const response = await fetch(path, {credentials: 'same-origin', signal: controller.signal, headers: {Accept: 'application/json'}});
        if (!response.ok) throw new CatalogRequestError(response.status);
        return response.json() as Promise<unknown>;
      })(),
      cancelled,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (cancel) signal.removeEventListener('abort', cancel);
  }
}

interface SearchState {
  key: string;
  result: CatalogSearchResult | null;
  loading: boolean;
  error: string;
  lastOffset: number;
  lastCount: number;
}

export function useCatalogSearch({query, category, brand, version = 0}: CatalogSearchInput) {
  const q = query.trim().replace(/\s+/g, ' ');
  const selectedCategory = category === 'All' ? '' : category.trim();
  const selectedBrand = brand.trim();
  const inputKey = JSON.stringify([q, selectedCategory, selectedBrand, version]);
  const context = useRef({inputKey, generation: 0});
  if (context.current.inputKey !== inputKey) context.current = {inputKey, generation: context.current.generation + 1};
  const key = JSON.stringify([context.current.generation, inputKey]);
  const latestKey = useRef(key);
  latestKey.current = key;
  const sequence = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState({key: '', offset: 0});
  const [state, setState] = useState<SearchState>({key: '', result: null, loading: true, error: '', lastOffset: 0, lastCount: 0});
  const offset = page.key === key ? page.offset : 0;

  useEffect(() => {
    const request = ++sequence.current;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && latestKey.current === key && sequence.current === request;
    setState(previous => ({
      key, result: offset > 0 && previous.key === key ? previous.result : null,
      loading: true, error: '', lastOffset: previous.key === key ? previous.lastOffset : 0, lastCount: previous.key === key ? previous.lastCount : 0,
    }));
    const timer = setTimeout(() => {
      if (q.length > 120 || selectedCategory.length > 120 || selectedBrand.length > 120) {
        if (current()) setState(previous => ({...previous, loading: false, error: 'Enter a search, category or brand of up to 120 characters.'}));
        return;
      }
      const parameters = new URLSearchParams({q, category: selectedCategory, brand: selectedBrand, limit: String(PAGE_SIZE), offset: String(offset)});
      void catalogJson(`/api/search?${parameters.toString()}`, controller.signal).then(value => {
        if (!current()) return;
        const result = searchFrom(value, offset);
        setState(previous => {
          if (!current()) return previous;
          const prior = offset > 0 && previous.key === key ? previous.result?.products || [] : [];
          const ids = new Set(prior.map(product => product.id));
          return {
            key, result: {...result, offset: 0, products: [...prior, ...result.products.filter(product => !ids.has(product.id))]},
            loading: false, error: '', lastOffset: offset, lastCount: result.products.length,
          };
        });
      }).catch(cause => {
        if (!current()) return;
        const error = cause instanceof CatalogRequestError && cause.status === 429
          ? 'Too many searches. Please wait a moment and try again.' : SEARCH_ERROR;
        setState(previous => ({...previous, loading: false, error}));
      });
    }, q && offset === 0 ? 250 : 0);
    return () => {controller.abort(); clearTimeout(timer);};
  }, [key, q, selectedCategory, selectedBrand, offset, attempt]);

  const visible = state.key === key ? state : {...state, result: null, loading: true, error: '', lastCount: 0, lastOffset: 0};
  const hasMore = !visible.error && !!visible.result && visible.lastCount > 0
    && visible.result.products.length < visible.result.total && visible.lastOffset + visible.lastCount <= MAX_OFFSET;
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const loadMore = useCallback(() => {
    if (visible.loading || !hasMore) return;
    setPage({key, offset: visible.lastOffset + visible.lastCount});
  }, [key, visible.loading, visible.lastOffset, visible.lastCount, hasMore]);

  return {result: visible.result, loading: visible.loading, error: visible.error, retry, loadMore, hasMore};
}

export function useBrands(version: string | number = 0) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{version: string | number; brands: CatalogBrand[]; loading: boolean; error: string}>({version, brands: [], loading: true, error: ''});
  const sequence = useRef(0);
  const latestVersion = useRef(version);
  latestVersion.current = version;
  useEffect(() => {
    const request = ++sequence.current;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && request === sequence.current && latestVersion.current === version;
    setState({version, brands: [], loading: true, error: ''});
    void catalogJson('/api/brands', controller.signal).then(value => {
      if (!current()) return;
      const brands = brandsFrom(value);
      setState({version, brands, loading: false, error: ''});
    }).catch(() => {if (current()) setState({version, brands: [], loading: false, error: BRANDS_ERROR});});
    return () => controller.abort();
  }, [version, attempt]);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  return state.version === version ? {...state, retry} : {version, brands: [], loading: true, error: '', retry};
}
