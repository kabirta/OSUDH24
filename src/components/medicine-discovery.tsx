import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {ArrowLeft, ArrowRight, Baby, HeartPulse, Leaf, MapPin, Package, Pill, ShieldPlus, Upload} from 'lucide-react';
import type {CatalogBrand} from '@/lib/catalog-search-types';
import type {Product} from '@/lib/types';
import {productPhoto} from '@/lib/product-photo';
import {ProductVisual} from '@/components/product-visual';
import './medicine-discovery.css';

interface Category {name: string; short: string}

export interface MedicineDiscoveryProps {
  products: Product[];
  categories: readonly Category[];
  brands: CatalogBrand[];
  categoryImages?: Record<string, string>;
  onBrowse: (category: string) => void;
  onSearch: (query: string) => void;
  onBrand: (brand: string) => void;
  onPrescription: () => void;
  onOffer: () => void;
  onOrders: () => void;
  onLocation: () => void;
}

function DiscoveryRail({title, navigationLabel, count, children}: {title: string; navigationLabel: string; count: number; children: ReactNode}) {
  const track = useRef<HTMLDivElement>(null);
  const id = useId();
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
  }, [count]);

  function move(direction: number) {
    const element = track.current;
    if (!element) return;
    element.scrollBy({
      left: direction * Math.max(180, element.clientWidth * 0.75),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }

  return <section className="medicine-discovery-section">
    <div className="medicine-discovery-heading">
      <h2>{title}</h2>
      {navigation.overflow && <div className="medicine-rail-controls">
        <button type="button" aria-label={`Previous ${navigationLabel}`} aria-controls={id} disabled={!navigation.previous} onClick={() => move(-1)}><ArrowLeft size={17} /></button>
        <button type="button" aria-label={`Next ${navigationLabel}`} aria-controls={id} disabled={!navigation.next} onClick={() => move(1)}><ArrowRight size={17} /></button>
      </div>}
    </div>
    <div ref={track} id={id} className="medicine-discovery-rail" role="list" aria-label={title} tabIndex={0}>{children}</div>
  </section>;
}

function CategoryGlyph({name}: {name: string}) {
  if (name === 'Medicines') return <Pill />;
  if (name === 'Mother & baby') return <Baby />;
  if (name === 'Health devices') return <HeartPulse />;
  if (name === 'Skin & personal care') return <ShieldPlus />;
  if (name === 'Vitamins & supplements') return <Leaf />;
  if (name === 'Diabetes care') return <HeartPulse />;
  return <Package />;
}

export function MedicineDiscovery({products, categories, brands, categoryImages = {}, onBrowse, onSearch, onBrand, onPrescription, onOffer, onOrders, onLocation}: MedicineDiscoveryProps) {
  const [slide, setSlide] = useState(0);
  const carouselId = useId();
  const photograph = products.find(product => product.type === 'Medicines' && productPhoto(product))
    || products.find(product => productPhoto(product));
  const offerPhotograph = products.find(product => product.type === 'Vitamins & supplements' && productPhoto(product)) || photograph;
  const slides = [
    {title: <>Medicines for<br /><span>your everyday care</span></>, copy: 'Search by name, brand or composition.', action: 'Shop medicines', onAction: () => onBrowse('All'), tone: 'care'},
    {title: <>Your cart.<br /><span>10% savings.</span></>, copy: 'Use WELCOME10 at checkout.', action: 'Use offer', onAction: onOffer, tone: 'offer'},
    {title: <>Healthcare,<br /><span>closer to home.</span></>, copy: 'Check your West Bengal delivery PIN.', action: 'Check PIN', onAction: onLocation, tone: 'location'},
  ];
  const active = slides[slide];
  const categoryTiles = [...categories.filter(category => category.name !== 'All'), {name: 'All', short: 'All medicines'}];
  const concerns: {label: string; category?: string; matcher?: RegExp; glyph: string; action: () => void}[] = [
    {label: 'Diabetes care', category: 'Diabetes care', glyph: 'Diabetes care', action: () => onBrowse('Diabetes care')},
    {label: 'Stomach care', matcher: /antacid|digestion|stomach/i, glyph: 'Medicines', action: () => onSearch('antacid')},
    {label: 'Cold & cough', matcher: /cough|cold|vapori[sz]er/i, glyph: 'Health & wellness', action: () => onSearch('cough')},
    {label: 'Vitamins', category: 'Vitamins & supplements', glyph: 'Vitamins & supplements', action: () => onBrowse('Vitamins & supplements')},
    {label: 'Skin care', category: 'Skin & personal care', glyph: 'Skin & personal care', action: () => onBrowse('Skin & personal care')},
    {label: 'Blood pressure', matcher: /blood pressure/i, glyph: 'Health devices', action: () => onSearch('blood pressure')},
    {label: 'First aid', matcher: /first aid|bandage|gauze|antiseptic/i, glyph: 'Skin & personal care', action: () => onSearch('first aid')},
    {label: 'Baby care', category: 'Mother & baby', glyph: 'Mother & baby', action: () => onBrowse('Mother & baby')},
  ];
  const brandTiles = new Map<string, {name: string; product?: Product}>();
  for (const product of products) {
    const name = product.brand?.trim();
    if (name && productPhoto(product) && !brandTiles.has(name.toLocaleLowerCase('en-IN'))) {
      brandTiles.set(name.toLocaleLowerCase('en-IN'), {name, product});
    }
  }
  for (const brand of [...brands].filter(item => item.name.trim() && item.count > 0)
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))) {
    const name = brand.name.trim();
    if (!brandTiles.has(name.toLocaleLowerCase('en-IN'))) brandTiles.set(name.toLocaleLowerCase('en-IN'), {name});
  }
  const visibleBrands = [...brandTiles.values()].slice(0, 16);

  return <div className="medicine-discovery">
      <div className="medicine-discovery-top" role="region" aria-roledescription="carousel" aria-label="Medicine highlights">
        <div id={carouselId} className={`medicine-banner medicine-banner-${active.tone}`} role="group" aria-roledescription="slide" aria-label={`${slide + 1} of ${slides.length}`} aria-live="polite">
          <div className="medicine-banner-content">
            <div className="medicine-banner-copy">
              <h2>{active.title}</h2>
              <p>{active.copy}</p>
              <button type="button" className="medicine-discovery-primary" onClick={active.onAction}>{active.action}</button>
            </div>
            <div className="medicine-banner-visual" aria-hidden="true">
              {slide === 0 && (photograph ? <ProductVisual key={photograph.id} product={photograph} /> : <Pill size={100} strokeWidth={1.25} />)}
              {slide === 1 && <div className="medicine-coupon-visual"><strong>10%</strong><span>WELCOME10</span></div>}
              {slide === 2 && <MapPin size={104} strokeWidth={1.15} />}
            </div>
          </div>
        </div>
        <section className="medicine-prescription-quick">
          <div className="medicine-prescription-copy">
            <h2>Have a prescription?</h2>
            <p>JPG, PNG or PDF. Up to 10 MB.</p>
          </div>
          <button type="button" className="medicine-discovery-primary" aria-label="Upload prescription" onClick={onPrescription}><Upload size={16} /><span className="medicine-upload-wide">Upload prescription</span><span className="medicine-upload-short">Upload</span></button>
          <div className="medicine-quick-links">
            <button type="button" onClick={onOrders}>Your orders</button>
            <button type="button" onClick={onLocation}>Delivery PIN</button>
          </div>
        </section>
        <div className="medicine-banner-navigation">
          <div className="medicine-rail-controls medicine-banner-arrows">
            <button type="button" aria-label="Previous medicine highlight" aria-controls={carouselId} onClick={() => setSlide(value => (value + slides.length - 1) % slides.length)}><ArrowLeft size={15} /></button>
            <button type="button" aria-label="Next medicine highlight" aria-controls={carouselId} onClick={() => setSlide(value => (value + 1) % slides.length)}><ArrowRight size={15} /></button>
          </div>
          <div className="medicine-banner-dots" role="group" aria-label="Choose medicine highlight">
            {slides.map((item, index) => <button key={item.tone} type="button" aria-label={`Show medicine highlight ${index + 1}`} aria-controls={carouselId} aria-pressed={index === slide} onClick={() => setSlide(index)}><span /></button>)}
          </div>
        </div>
      </div>

      <div className="medicine-platform-heading"><h1 id="medicine-home-heading" tabIndex={-1}>Osudh24: Medicines &amp; everyday care</h1></div>

      <div className="medicine-discovery-container">
        <section className="medicine-welcome-offer" aria-label="WELCOME10 offer">
          <div className="medicine-offer-picture" aria-hidden="true">{offerPhotograph ? <ProductVisual key={offerPhotograph.id} product={offerPhotograph} /> : <Pill size={62} strokeWidth={1.25} />}</div>
          <div className="medicine-offer-copy"><h2>Save 10% on your cart.</h2><p>Use WELCOME10 at checkout.</p></div>
          <button type="button" className="medicine-discovery-primary medicine-offer-button" onClick={onOffer}>Use offer</button>
        </section>

      <DiscoveryRail title="Shop by category" navigationLabel="categories" count={categoryTiles.length}>
        {categoryTiles.map(category => {
          const categoryImage = categoryImages[category.name === 'All' ? 'Medicines' : category.name];
          const representative = category.name === 'All' ? photograph : products.find(product => product.type === category.name && productPhoto(product));
          return <div role="listitem" key={category.name} className="medicine-category-item">
            <button type="button" onClick={() => onBrowse(category.name)}>
              <span className="medicine-category-picture" aria-hidden="true">{categoryImage ? <img src={categoryImage} alt="" loading="lazy" /> : representative ? <ProductVisual key={representative.id} product={representative} /> : <CategoryGlyph name={category.name} />}</span>
              <span>{category.short}</span>
            </button>
          </div>;
        })}
      </DiscoveryRail>

      <DiscoveryRail title="Shop by health concerns" navigationLabel="health concerns" count={concerns.length}>
        {concerns.map(concern => {
          const concernImage = categoryImages[concern.label];
          const representative = products.find(product => productPhoto(product) && (concern.matcher
            ? concern.matcher.test([product.name, product.brand, ...(product.composition || [])].join(' '))
            : product.type === concern.category));
          return <div key={concern.label} role="listitem" className="medicine-concern-item">
            <button type="button" onClick={concern.action}>
              <span className="medicine-category-picture" aria-hidden="true">{concernImage ? <img src={concernImage} alt="" loading="lazy" /> : representative ? <ProductVisual key={representative.id} product={representative} /> : <CategoryGlyph name={concern.glyph} />}</span>
              <span>{concern.label}</span>
            </button>
          </div>;
        })}
      </DiscoveryRail>

      {visibleBrands.length > 0 && <DiscoveryRail title="Featured brands" navigationLabel="brands" count={visibleBrands.length}>
        {visibleBrands.map(brand => <div role="listitem" key={brand.name} className="medicine-brand-item"><button type="button" onClick={() => onBrand(brand.name)}><span className="medicine-brand-picture" aria-hidden="true">{brand.product ? <ProductVisual key={brand.product.id} product={brand.product} /> : <Package size={38} strokeWidth={1.2} />}</span><strong>{brand.name}</strong></button></div>)}
      </DiscoveryRail>}
    </div>
  </div>;
}
