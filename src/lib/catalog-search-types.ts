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
  version?: string | number;
}
