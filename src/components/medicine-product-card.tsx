import {useEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, Minus, Plus} from 'lucide-react';
import type {Product} from '@/lib/types';
import {money, productPricing} from '@/lib/product-display';
import {ProductVisual} from './product-visual';
import {BrandHeading} from './brand-heading';

interface CardProps {
  product: Product;
  busy: boolean;
  quantity: number;
  onOpen: (product: Product) => void;
  onAdd: (id: number, delta?: number) => void;
  onBrand: (brand: string) => void;
  showComposition?: boolean;
}

export function MedicineProductCard({product, busy, quantity, onOpen, onAdd, onBrand, showComposition = false}: CardProps) {
  const {discountPct, savings, mrpOnly, priceUnavailable} = productPricing(product);
  return <article className="store-product">
    <div>
      <div className="store-product-photo">
        <button type="button" aria-label={`View ${product.name} details and images`} onClick={() => onOpen(product)}><ProductVisual product={product} /></button>
      </div>
      <h3><button type="button" className="store-product-title" title={product.name} onClick={() => onOpen(product)}>{product.name}</button></h3>
      <p className="mt-1 text-[13px] text-slate-500">{product.size}</p>
      {product.brand && <button type="button" className="store-product-brand mt-2 text-xs font-semibold text-[#1e40af] hover:underline" onClick={() => onBrand(product.brand || '')}>{product.brand}</button>}
      {showComposition && !!product.composition?.length && <p className="store-product-composition">{product.composition.join(' + ')}</p>}
      {product.orderable === false && <p className="product-stock-pending">Stock unverified</p>}
    </div>
    <div className="store-product-footer">
      <div className="medicine-card-price">
        <strong className="store-product-price">{mrpOnly && <span className="medicine-mrp-label">MRP </span>}{money(product.price)}</strong>
        {savings > 0 && <del>{money(product.old)}</del>}
        {discountPct > 0 && <span className="medicine-card-discount">{discountPct}% off</span>}
      </div>
      {quantity > 0 ? <div className="quantity">
        <button type="button" aria-label={`Remove one ${product.name}`} disabled={busy} onClick={() => onAdd(product.id, -1)}><Minus size={14} /></button>
        <b>{quantity}</b>
        <button type="button" aria-label={`Add one ${product.name}`} disabled={busy || quantity >= 99 || product.orderable === false || priceUnavailable} onClick={() => onAdd(product.id, 1)}><Plus size={14} /></button>
      </div> : <button type="button" className="store-add" disabled={busy || product.orderable === false || priceUnavailable} onClick={() => onAdd(product.id, 1)}>{product.orderable === false || priceUnavailable ? 'Unavailable' : 'ADD'}</button>}
    </div>
  </article>;
}

interface ShelfProps {
  title: string;
  products: Product[];
  cart: Record<number, number>;
  busy: boolean;
  onOpen: (product: Product) => void;
  onAdd: (id: number, delta?: number) => void;
  onBrand: (brand: string) => void;
  onBrowse?: () => void;
  onClear?: () => void;
}

export function MedicineProductShelf(props: ShelfProps) {
  const track = useRef<HTMLDivElement>(null);
  const [navigation, setNavigation] = useState({overflow: false, previous: false, next: false});
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const update = () => {
      const maximum = element.scrollWidth - element.clientWidth;
      setNavigation({overflow: maximum > 2, previous: element.scrollLeft > 2, next: element.scrollLeft < maximum - 2});
    };
    update();
    element.addEventListener('scroll', update, {passive: true});
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {element.removeEventListener('scroll', update); observer.disconnect();};
  }, [props.products.length]);
  if (!props.products.length) return null;
  const move = (direction: number) => {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    track.current?.scrollBy({left: direction * Math.max(240, track.current.clientWidth * 0.8), behavior});
  };
  return <section className="medicine-product-shelf" aria-label={props.title}>
    <div className="medicine-shelf-heading"><h2><BrandHeading text={props.title} /></h2><div>
      {props.onBrowse && <button type="button" className="medicine-text-action" onClick={props.onBrowse}>See all<ChevronRight size={13} /></button>}
      {props.onClear && <button type="button" className="medicine-text-action medicine-clear-history" onClick={props.onClear}>Clear</button>}
      {navigation.overflow && <>
        <button type="button" className="medicine-rail-control" aria-label={`Previous ${props.title.toLowerCase()}`} disabled={!navigation.previous} onClick={() => move(-1)}><ChevronLeft size={18} /></button>
        <button type="button" className="medicine-rail-control" aria-label={`Next ${props.title.toLowerCase()}`} disabled={!navigation.next} onClick={() => move(1)}><ChevronRight size={18} /></button>
      </>}
    </div></div>
    <div className="medicine-product-track" ref={track} role="region" tabIndex={0} aria-label={`${props.title} products`}>
      {props.products.map(product => <MedicineProductCard key={product.id} product={product} busy={props.busy} quantity={props.cart[product.id] || 0} onOpen={props.onOpen} onAdd={props.onAdd} onBrand={props.onBrand} />)}
    </div>
  </section>;
}
