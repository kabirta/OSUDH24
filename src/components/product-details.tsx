import {useEffect, useId, useRef, useState} from 'react';
import {ArrowUpRight, LoaderCircle, Package, X} from 'lucide-react';
import type {CatalogProductImage, Product} from '@/lib/types';
import {productDetailsFrom} from '@/lib/use-catalog-search';
import {money, productPricing, sourceCapture} from '@/lib/product-display';
import {productPhoto} from '@/lib/product-photo';
import './product-details.css';

interface Props {
  product: Product;
  busy: boolean;
  onClose: () => void;
  onAdd: (id: number) => void;
}

export function ProductDetails({product: initialProduct, busy, onClose, onAdd}: Props) {
  const [product, setProduct] = useState(initialProduct);
  const [images, setImages] = useState<CatalogProductImage[]>([]);
  const [selected, setSelected] = useState('');
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLElement>(null);
  const titleId = useId();

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {event.preventDefault(); onClose();}
      if (event.key !== 'Tab' || !dialog.current) return;
      const focusable = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),[tabindex="0"]'));
      const first = focusable[0], last = focusable.at(-1);
      if (!first) {event.preventDefault(); dialog.current.focus(); return;}
      if (!focusable.includes(document.activeElement as HTMLElement)) {event.preventDefault(); (event.shiftKey ? last : first)?.focus();}
      else if (event.shiftKey && document.activeElement === first) {event.preventDefault(); last?.focus();}
      else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first.focus();}
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let active = true;
    setLoading(true); setError('');
    void fetch(`/api/products/${initialProduct.id}`, {credentials: 'same-origin', signal: controller.signal, headers: {Accept: 'application/json'}})
      .then(async response => {
        if (!response.ok) throw new Error('Product details could not be loaded.');
        const value: unknown = await response.json();
        const result = productDetailsFrom(value, initialProduct.id);
        if (active) {setProduct(result.product); setImages(result.images); setSelected(''); setFailedImages([]);}
      }).catch(() => {if (active) setError('Product details could not be loaded. Please try again.');})
      .finally(() => {clearTimeout(timeout); if (active) setLoading(false);});
    return () => {active = false; clearTimeout(timeout); controller.abort();};
  }, [initialProduct.id, attempt]);

  const pricing = productPricing(product);
  const fallback = productPhoto(product);
  const managedImage = fallback && product.imageId && fallback.src === `/api/product-images/${product.imageId}`
    ? {id: product.imageId, url: fallback.src, alt: fallback.alt} : null;
  const galleryImages = managedImage ? [managedImage, ...images.filter(item => item.id !== managedImage.id)] : images;
  const visibleImages = galleryImages.filter(item => !failedImages.includes(item.id));
  const activeImage = visibleImages.find(item => item.id === selected) || visibleImages[0];
  const fallbackId = managedImage?.id || (product.sourceImageId && fallback?.src === `/api/catalog-images/${product.sourceImageId}` ? product.sourceImageId : 'fallback');
  const currentPhoto = activeImage || (fallback && !failedImages.includes(fallbackId) ? {id: fallbackId, url: fallback.src, alt: fallback.alt} : null);
  const source = product.source;
  const stockPending = product.orderable === false;

  return <div className="product-detail-backdrop" onClick={event => {if (event.target === event.currentTarget) onClose();}}>
    <section ref={dialog} tabIndex={-1} className="product-detail-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" className="product-detail-close" aria-label="Close product details" onClick={onClose}><X size={22} /></button>
      <div className="product-detail-layout">
        <div className="product-detail-gallery">
          <div className="product-detail-photo">
            {currentPhoto ? <img src={currentPhoto.url} alt={currentPhoto.alt || product.name} onError={() => setFailedImages(previous => [...previous, currentPhoto.id])} />
              : <div className="product-detail-no-photo"><Package size={44} /><span>Product image unavailable</span></div>}
          </div>
          {visibleImages.length > 1 && <div className="product-detail-thumbnails" role="group" aria-label="Product images">
            {visibleImages.map((item, index) => <button type="button" key={item.id} aria-label={`View product image ${index + 1}`} aria-pressed={activeImage?.id === item.id} onClick={() => setSelected(item.id)}><img src={item.url} alt="" loading="lazy" onError={() => setFailedImages(previous => [...previous, item.id])} /></button>)}
          </div>}
          {loading && <p className="product-detail-status" role="status"><LoaderCircle size={15} className="catalog-search-spinner" />Loading product details…</p>}
          {error && <div className="product-detail-error" role="alert"><p>{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>}
        </div>
        <div className="product-detail-info">
          <p className="product-detail-category">{product.type}</p>
          <h2 id={titleId}>{product.name}</h2>
          <p className="product-detail-pack">{product.size}</p>
          <dl className="product-detail-facts">
            {product.brand && <><dt>Brand</dt><dd>{product.brand}</dd></>}
            {product.manufacturer && <><dt>Manufacturer</dt><dd>{product.manufacturer}</dd></>}
            {!!product.composition?.length && <><dt>Composition</dt><dd>{product.composition.join(' + ')}</dd></>}
          </dl>
          {product.description && <div className="product-detail-description"><h3>About this product</h3><p>{product.description}</p></div>}
          <div className="product-detail-pricing">
            {!pricing.priceUnavailable && <span>{pricing.mrpOnly ? 'MRP' : 'Price'}</span>}<strong>{money(product.price)}</strong>
            {pricing.savings > 0 && <><del>MRP {money(product.old)}</del><small>{pricing.discountPct}% off · Save {money(pricing.savings)}</small></>}
          </div>
          {source && <div className="product-detail-source">
            <h3>Tata 1mg reference</h3>
            <p>{source.priceKind === 'unavailable' ? 'Price unavailable at capture' : [source.mrp !== null ? `MRP ${money(source.mrp)}` : '', source.salePrice !== null ? `Listed price ${money(source.salePrice)}` : ''].filter(Boolean).join(' · ')}</p>
            <p>Captured {sourceCapture(product) || 'date unavailable'}</p>
            <p>Source availability: {source.availability === 'in_stock' ? 'In stock at capture' : source.availability === 'out_of_stock' ? 'Out of stock at capture' : 'Not confirmed'}</p>
            {source.prescriptionRequired !== null && <p>{source.prescriptionRequired ? 'Prescription required' : 'Source lists no prescription requirement'}</p>}
            <a href={source.url} target="_blank" rel="noopener noreferrer">View source <ArrowUpRight size={14} /></a>
          </div>}
          {stockPending && <p className="product-stock-pending" role="status">Osudh24 stock awaiting review</p>}
          <button type="button" className="primary product-detail-add" disabled={busy || stockPending || pricing.priceUnavailable} onClick={() => onAdd(product.id)}>{pricing.priceUnavailable ? 'Price unavailable' : stockPending ? 'Stock awaiting review' : 'Add to Care Bag'}</button>
        </div>
      </div>
    </section>
  </div>;
}
