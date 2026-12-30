import type {Product} from './types';

export interface CatalogBrand {
  name: string;
  count: number;
}

export interface CatalogSearchResult {
  products: Product[];
  total: number;
  query: string;
  engine: 'elasticsearch' | 'catalog';
  suggestions: string[];
  limit: number;
  offset: number;
}

export interface CatalogSearchInput {
  query: string;
  category: string;
  brand: string;
  sort?: 'relevance' | 'price-asc' | 'price-desc' | 'name-asc' | 'discount-desc';
  minPrice?: number;
  maxPrice?: number;
  availability?: 'all' | 'orderable';
  version?: string | number;
}
