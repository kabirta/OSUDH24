import {useCallback, useEffect, useRef, useState} from 'react';
import type {CatalogProductImage, Product} from './types';
import type {CatalogBrand, CatalogSearchInput, CatalogSearchResult} from './catalog-search-types';

const PAGE_SIZE = 20;
const MAX_SEARCH_OFFSET = 1000;
const MAX_BROWSE_OFFSET = 1_000_000;
const BRAND_PAGE_SIZE = 100;
const REQUEST_TIMEOUT = 12_000;
const SEARCH_ERROR = 'Search is temporarily unavailable. You can still browse products and brands.';
const BRANDS_ERROR = 'Brands could not be loaded. Please try again.';

class CatalogRequestError extends Error {
  constructor(readonly status: number) {super('Catalog request failed.');}
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const whole = (value: unknown, maximum: number) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= maximum;
const string = (value: unknown, maximum: number): value is string => typeof value === 'string' && value.length <= maximum && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
const money = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000_000
  && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = /^[0-9a-f]{64}$/;
const imageText = (value: unknown): value is string => string(value, 240) && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value);

export function catalogImageFrom(value: unknown): {id: string; url: string; alt: string} {
  if (!object(value) || typeof value.id !== 'string' || !imageText(value.alt)
    || !((uuid.test(value.id) && value.url === `/api/product-images/${value.id}`)
      || (hash.test(value.id) && value.url === `/api/catalog-images/${value.id}`))) throw new Error('Invalid product image.');
  return {id: value.id, url: String(value.url), alt: value.alt};
}

function sourceFrom(value: unknown): NonNullable<Product['source']> {
  if (!object(value) || value.provider !== 'tata1mg' || !string(value.productId, 20) || !/^[1-9][0-9]{0,19}$/.test(value.productId)
    || !['drugs', 'otc'].includes(String(value.category)) || !string(value.url, 1000)
    || !new RegExp(`^https://www\\.1mg\\.com/${value.category}/[a-zA-Z0-9][a-zA-Z0-9%._-]*-${value.category === 'otc' ? 'otc' : ''}${value.productId}$`).test(value.url)
    || !string(value.checkedAt, 40) || !/^\d{4}-\d{2}-\d{2}T/.test(value.checkedAt) || !Number.isFinite(Date.parse(value.checkedAt))
    || value.currency !== 'INR' || !['discounted', 'mrp', 'unavailable'].includes(String(value.priceKind))
    || !(value.mrp === null || money(value.mrp)) || !(value.salePrice === null || money(value.salePrice))
    || !(value.prescriptionRequired === null || typeof value.prescriptionRequired === 'boolean')) throw new Error('Invalid source details.');
  if (value.city !== undefined && value.city !== null && !string(value.city, 160)) throw new Error('Invalid source city.');
  if (value.pincode !== undefined && value.pincode !== null && (!string(value.pincode, 6) || !/^[1-9][0-9]{5}$/.test(value.pincode))) throw new Error('Invalid source PIN.');
  if (value.availability !== undefined && value.availability !== null && !['in_stock', 'out_of_stock'].includes(String(value.availability))) throw new Error('Invalid source availability.');
  if (money(value.mrp) && money(value.salePrice) && value.salePrice > value.mrp) throw new Error('Invalid source price.');
  if (value.priceKind === 'discounted' && value.salePrice === null) throw new Error('Invalid source price.');
  if (value.priceKind === 'unavailable' && (value.mrp !== null || value.salePrice !== null)) throw new Error('Invalid source price.');
  return {
    provider: 'tata1mg', productId: value.productId, category: value.category as 'drugs' | 'otc', url: value.url,
    checkedAt: value.checkedAt, currency: 'INR', priceKind: value.priceKind as 'discounted' | 'mrp' | 'unavailable',
    mrp: value.mrp as number | null, salePrice: value.salePrice as number | null, prescriptionRequired: value.prescriptionRequired as boolean | null,
    ...(value.city === undefined ? {} : {city: value.city as string | null}),
    ...(value.pincode === undefined ? {} : {pincode: value.pincode as string | null}),
    ...(value.availability === undefined ? {} : {availability: value.availability as 'in_stock' | 'out_of_stock' | null}),
  };
}

export function productFrom(value: unknown): Product {
  if (!object(value) || !whole(value.id, Number.MAX_SAFE_INTEGER) || value.id === 0) throw new Error('Invalid product.');
  const source = value.source === undefined ? undefined : sourceFrom(value.source);
  const unavailablePrice = value.price === null && value.old === null && value.orderable === false && source?.priceKind === 'unavailable';
  if (!unavailablePrice && (!money(value.price) || !money(value.old) || value.old === 0 || value.old < value.price)) throw new Error('Invalid product.');
  for (const key of ['name', 'type', 'size', 'color', 'label', 'sub']) if (!string(value[key], 1000)) throw new Error('Invalid product.');
  if (!String(value.name).trim()) throw new Error('Invalid product.');
  const product = Object.fromEntries(['id', 'name', 'type', 'size', 'price', 'old', 'color', 'label', 'sub'].map(key => [key, value[key]])) as unknown as Product;
  const metadata: Record<string, unknown> = {};
  if (value.description !== undefined) {
    if (!string(value.description, 1000)) throw new Error('Invalid description.');
    metadata.description = value.description;
  }
  if (value.orderable !== undefined) {
    if (typeof value.orderable !== 'boolean') throw new Error('Invalid ordering status.');
    metadata.orderable = value.orderable;
  }
  if (source !== undefined) metadata.source = source;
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
  if (value.imageId !== undefined || value.imageUrl !== undefined || value.imageAlt !== undefined) {
    catalogImageFrom({id: value.imageId, url: value.imageUrl, alt: value.imageAlt});
    if (!string(value.imageId, 36) || !uuid.test(value.imageId)) throw new Error('Invalid product image.');
    metadata.imageId = value.imageId;
    metadata.imageUrl = value.imageUrl;
    metadata.imageAlt = value.imageAlt;
  }
  if (value.sourceImageId !== undefined || value.sourceImageUrl !== undefined || value.sourceImageAlt !== undefined) {
    catalogImageFrom({id: value.sourceImageId, url: value.sourceImageUrl, alt: value.sourceImageAlt});
    if (!string(value.sourceImageId, 64) || !hash.test(value.sourceImageId)) throw new Error('Invalid source image.');
    metadata.sourceImageId = value.sourceImageId;
    metadata.sourceImageUrl = value.sourceImageUrl;
    metadata.sourceImageAlt = value.sourceImageAlt;
  }
  return {...product, ...metadata};
}

export function productDetailsFrom(value: unknown, id: number): {product: Product; images: CatalogProductImage[]} {
  if (!object(value) || !whole(id, Number.MAX_SAFE_INTEGER) || id === 0 || !Array.isArray(value.images) || value.images.length > 100) throw new Error('Invalid product details.');
  const product = productFrom(value.product);
  if (product.id !== id) throw new Error('Invalid product details.');
  const images = value.images.map(catalogImageFrom);
  if (new Set(images.map(item => item.id)).size !== images.length) throw new Error('Invalid product images.');
  return {product, images};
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

function brandsFrom(value: unknown, offset: number): {brands: CatalogBrand[]; total: number; limit: number; offset: number} {
  if (!object(value) || !Array.isArray(value.brands) || value.brands.length > BRAND_PAGE_SIZE
    || !whole(value.total, Number.MAX_SAFE_INTEGER) || !whole(value.limit, 200) || value.limit === 0
    || value.offset !== offset || value.brands.length > Number(value.limit) || Number(value.total) < value.brands.length) throw new Error('Invalid brand response.');
  const seen = new Set<string>();
  const brands = value.brands.map(item => {
    if (!object(item) || !string(item.name, 120) || !item.name.trim() || !whole(item.count, Number.MAX_SAFE_INTEGER) || item.count === 0) throw new Error('Invalid brand.');
    const name = item.name.trim();
    const key = name.toLocaleLowerCase('en-US');
    if (seen.has(key)) throw new Error('Duplicate brand.');
    seen.add(key);
    return {name, count: Number(item.count)};
  }).sort((a, b) => a.name.localeCompare(b.name));
  return {brands, total: Number(value.total), limit: Number(value.limit), offset};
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

export function useCatalogSearch({query, category, brand, version = 0, sort = 'relevance', minPrice, maxPrice, availability = 'all'}: CatalogSearchInput) {
  const q = query.trim().replace(/\s+/g, ' ');
  const selectedCategory = category === 'All' ? '' : category.trim();
  const selectedBrand = brand.trim();
  const inputKey = JSON.stringify([q, selectedCategory, selectedBrand, version, sort, String(minPrice), String(maxPrice), availability]);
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
      if (!['relevance', 'price-asc', 'price-desc', 'name-asc', 'discount-desc'].includes(sort) || !['all', 'orderable'].includes(availability)) {
        if (current()) setState(previous => ({...previous, loading: false, error: 'Choose valid catalog filters.'}));
        return;
      }
      if ((minPrice !== undefined && !money(minPrice)) || (maxPrice !== undefined && !money(maxPrice))
        || (minPrice !== undefined && maxPrice !== undefined && Math.round(minPrice * 100) > Math.round(maxPrice * 100))) {
        if (current()) setState(previous => ({...previous, loading: false, error: 'Enter a valid price range.'}));
        return;
      }
      if (q && (sort !== 'relevance' || minPrice !== undefined || maxPrice !== undefined || availability !== 'all')) {
        if (current()) setState(previous => ({...previous, loading: false, error: 'Clear your search to use price, sorting or availability filters.'}));
        return;
      }
      const parameters = new URLSearchParams({q, category: selectedCategory, brand: selectedBrand, limit: String(PAGE_SIZE), offset: String(offset)});
      if (sort !== 'relevance') parameters.set('sort', sort);
      if (minPrice !== undefined) parameters.set('minPrice', String(Math.round(minPrice * 100) / 100));
      if (maxPrice !== undefined) parameters.set('maxPrice', String(Math.round(maxPrice * 100) / 100));
      if (availability !== 'all') parameters.set('availability', availability);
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
  }, [key, q, selectedCategory, selectedBrand, sort, minPrice, maxPrice, availability, offset, attempt]);

  const visible = state.key === key ? state : {...state, result: null, loading: true, error: '', lastCount: 0, lastOffset: 0};
  const hasMore = !visible.error && !!visible.result && visible.lastCount > 0
    && visible.result.products.length < visible.result.total && visible.lastOffset + visible.lastCount <= (q ? MAX_SEARCH_OFFSET : MAX_BROWSE_OFFSET);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const loadMore = useCallback(() => {
    if (visible.loading || !hasMore) return;
    setPage({key, offset: visible.lastOffset + visible.lastCount});
  }, [key, visible.loading, visible.lastOffset, visible.lastCount, hasMore]);

  return {result: visible.result, loading: visible.loading, error: visible.error, retry, loadMore, hasMore};
}

interface BrandsState {
  key: string;
  brands: CatalogBrand[];
  total: number;
  loading: boolean;
  error: string;
  lastOffset: number;
  lastCount: number;
}

export function useBrands(version: string | number = 0, query = '') {
  const q = query.trim().replace(/\s+/g, ' ');
  const inputKey = JSON.stringify([q, version]);
  const context = useRef({inputKey, generation: 0});
  if (context.current.inputKey !== inputKey) context.current = {inputKey, generation: context.current.generation + 1};
  const key = JSON.stringify([context.current.generation, inputKey]);
  const latestKey = useRef(key);
  latestKey.current = key;
  const sequence = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState({key: '', offset: 0});
  const [state, setState] = useState<BrandsState>({key: '', brands: [], total: 0, loading: true, error: '', lastOffset: 0, lastCount: 0});
  const offset = page.key === key ? page.offset : 0;
  useEffect(() => {
    const request = ++sequence.current;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && request === sequence.current && latestKey.current === key;
    setState(previous => ({
      key, brands: offset > 0 && previous.key === key ? previous.brands : [],
      total: previous.key === key ? previous.total : 0, loading: true, error: '',
      lastOffset: previous.key === key ? previous.lastOffset : 0, lastCount: previous.key === key ? previous.lastCount : 0,
    }));
    const timer = setTimeout(() => {
      if (q.length > 120) {
        if (current()) setState(previous => ({...previous, loading: false, error: 'Enter a brand of up to 120 characters.'}));
        return;
      }
      const parameters = new URLSearchParams({q, limit: String(BRAND_PAGE_SIZE), offset: String(offset)});
      void catalogJson(`/api/brands?${parameters.toString()}`, controller.signal).then(value => {
        if (!current()) return;
        const result = brandsFrom(value, offset);
        setState(previous => {
          if (!current()) return previous;
          const prior = offset > 0 && previous.key === key ? previous.brands : [];
          const seen = new Set(prior.map(brand => brand.name.toLocaleLowerCase('en-US')));
          return {key, brands: [...prior, ...result.brands.filter(brand => !seen.has(brand.name.toLocaleLowerCase('en-US')))],
            total: result.total, loading: false, error: '', lastOffset: offset, lastCount: result.brands.length};
        });
      }).catch(() => {if (current()) setState(previous => ({...previous, loading: false, error: BRANDS_ERROR}));});
    }, q && offset === 0 ? 250 : 0);
    return () => {controller.abort(); clearTimeout(timer);};
  }, [key, q, offset, attempt]);
  const visible = state.key === key ? state : {...state, key, brands: [], total: 0, loading: true, error: '', lastOffset: 0, lastCount: 0};
  const hasMore = !visible.error && visible.lastCount > 0 && visible.brands.length < visible.total
    && visible.lastOffset + visible.lastCount <= MAX_BROWSE_OFFSET;
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const loadMore = useCallback(() => {
    if (visible.loading || !hasMore) return;
    setPage({key, offset: visible.lastOffset + visible.lastCount});
  }, [key, visible.loading, visible.lastOffset, visible.lastCount, hasMore]);
  return {...visible, retry, hasMore, loadMore};
}
