import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {ArrowLeft, ArrowRight, Baby, ChevronLeft, ChevronRight, HeartPulse, Leaf, MessageCircle, Package, Phone, Pill, ShieldPlus, Upload} from 'lucide-react';
import type {CatalogBrand} from '@/lib/catalog-search-types';
import type {Product} from '@/lib/types';
import {productPhoto} from '@/lib/product-photo';
import {ProductVisual} from '@/components/product-visual';
import {BrandHeading} from '@/components/brand-heading';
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
  onDoctors: () => void;
  onLabTests: () => void;
  onHelp: () => void;
  onOffer: () => void;
  onOrders: () => void;
  onLocation: () => void;
}

const SUPPORT_PHONE_RAW = '+919242427072';
const SUPPORT_WA_URL = 'https://wa.me/919242427072?text=' + encodeURIComponent('Hello Osudh24, I would like to order medicines.');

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
      <h2><BrandHeading text={title} /></h2>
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

export function PromoBannersCarousel({onBrowse, onLabTests}: {onBrowse: (cat: string) => void; onLabTests: () => void}) {
  const [origSlide, setOrigSlide] = useState(0);
  const origCarouselId = useId();
  const origBanners = [
    {id: 'orig-diabetes', img: '/campaign-banners/orig_diabetes.jpg', alt: 'Stay Ahead of Diabetes with Regular Monitoring', onClick: () => onBrowse('Diabetes care')},
    {id: 'orig-bp', img: '/campaign-banners/orig_bp.jpg', alt: 'Complimentary blood pressure check-up with every online medicine order', onClick: onLabTests},
    {id: 'orig-delivery', img: '/campaign-banners/orig_delivery.jpg', alt: 'Get Your Medicines Delivered Fast & Free — 18 to 60% Off on all medicines', onClick: () => onBrowse('Medicines')},
    {id: 'orig-family', img: '/campaign-banners/orig_family.jpg', alt: 'Prioritize Wellness, Prevent Future Risks — 18 to 60% Off on all medicines', onClick: () => onBrowse('All')},
  ];
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setInterval(() => setOrigSlide(v => (v + 1) % origBanners.length), 5600);
    return () => window.clearInterval(t);
  }, [origBanners.length]);
  const activeOrig = origBanners[origSlide];
  return (
    <section className="promo-strip-section" aria-roledescription="carousel" aria-label="Osudh24 highlights">
      <button id={origCarouselId} type="button" className="promo-carousel-card" onClick={activeOrig.onClick} aria-label={activeOrig.alt}>
        <img src={activeOrig.img} alt={activeOrig.alt} className="promo-carousel-img" />
      </button>
      <div className="promo-carousel-controls">
        <button type="button" className="promo-arrow-btn" aria-label="Previous highlight" aria-controls={origCarouselId} onClick={() => setOrigSlide(v => (v + origBanners.length - 1) % origBanners.length)}>
          <ChevronLeft size={16} />
        </button>
        <div className="hero-carousel-dots" role="group" aria-label="Choose highlight">
          {origBanners.map((b, i) => (
            <button key={b.id} type="button" aria-label={`Show highlight ${i + 1}`} aria-controls={origCarouselId} aria-pressed={i === origSlide} onClick={() => setOrigSlide(i)} className="app-hero-dot" style={{width: i === origSlide ? 22 : 7, background: i === origSlide ? '#3b6fd8' : '#cbd5e1'}} />
          ))}
        </div>
        <button type="button" className="promo-arrow-btn" aria-label="Next highlight" aria-controls={origCarouselId} onClick={() => setOrigSlide(v => (v + 1) % origBanners.length)}>
          <ChevronRight size={16} />
        </button>
      </div>
    </section>
  );
}

export function MedicineDiscovery({products, categories, brands, categoryImages = {}, onBrowse, onSearch, onBrand, onPrescription, onDoctors, onLabTests}: MedicineDiscoveryProps) {
  const [heroSlide, setHeroSlide] = useState(0);
  const heroCarouselId = useId();
  const photograph = products.find(product => product.type === 'Medicines' && productPhoto(product))
    || products.find(product => productPhoto(product));

  const heroBanners = [
    {
      id: 'diabetes',
      img: '/campaign-banners/banner_diabetes.jpg',
      pos: 'right center',
      bg: '#064e3b',
      scrim: 'linear-gradient(90deg, rgba(4,47,38,0.92) 0%, rgba(4,47,38,0.52) 48%, rgba(4,47,38,0) 74%)',
      dot: '#4ade80',
      badge: 'DIABETES CARE',
      titleLead: 'Stay Ahead of',
      titleItalic: 'Diabetes',
      subtitle: 'Smart glucometers, test strips & daily blood sugar tracking at home.',
      cta: 'Shop Devices',
      ctaBg: '#3b6fd8',
      ctaColor: '#ffffff',
      onClick: () => onBrowse('Diabetes care'),
    },
    {
      id: 'family',
      img: '/campaign-banners/banner_family.jpg',
      pos: 'right 14%',
      bg: '#0c2d6b',
      scrim: 'linear-gradient(90deg, rgba(10,36,88,0.92) 0%, rgba(10,36,88,0.50) 46%, rgba(10,36,88,0) 72%)',
      dot: '#38bdf8',
      badge: 'FAMILY WELLNESS',
      titleLead: '18–60% Off',
      titleItalic: 'All Medicines',
      subtitle: 'Preventive health check-ups & trusted everyday care for your entire family.',
      cta: 'Explore Medicines',
      ctaBg: '#ffffff',
      ctaColor: '#0f2952',
      onClick: () => onBrowse('All'),
    },
    {
      id: 'delivery',
      img: '/campaign-banners/banner_delivery.jpg',
      pos: 'right 2%',
      bg: '#121d59',
      scrim: 'linear-gradient(90deg, rgba(12,20,68,0.94) 0%, rgba(12,20,68,0.56) 46%, rgba(12,20,68,0) 72%)',
      dot: '#38bdf8',
      badge: 'EXPRESS DELIVERY',
      titleLead: 'Delivered',
      titleItalic: 'Fast & Free',
      subtitle: 'Genuine medicines delivered right to your doorstep in 2–4 hrs.',
      cta: 'Order Now',
      ctaBg: '#3b6fd8',
      ctaColor: '#ffffff',
      onClick: () => onBrowse('Medicines'),
    },
    {
      id: 'bp',
      img: '/campaign-banners/banner_bp.jpg',
      pos: 'right 18%',
      bg: '#007268',
      scrim: 'linear-gradient(90deg, rgba(0,66,60,0.92) 0%, rgba(0,66,60,0.52) 44%, rgba(0,66,60,0) 68%)',
      dot: '#5eead4',
      badge: 'FREE CHECK-UP',
      titleLead: 'Complimentary',
      titleItalic: 'BP Check-up',
      subtitle: 'Enjoy a free doorstep blood pressure check-up with every online order.',
      cta: 'Book Lab / BP',
      ctaBg: '#ffffff',
      ctaColor: '#065f56',
      onClick: onLabTests,
    },
  ];

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t1 = window.setInterval(() => setHeroSlide(v => (v + 1) % heroBanners.length), 5000);
    return () => { window.clearInterval(t1); };
  }, [heroBanners.length]);

  const activeHero = heroBanners[heroSlide];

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
  const services = [
    {name: 'Medicines', caption: 'SHOP NOW', image: 'tile_med', tone: 'medicines', action: () => onBrowse('Medicines')},
    {name: 'Upload Rx', caption: 'UPLOAD NOW', image: 'tile_rx', tone: 'prescription', action: onPrescription},
    {name: 'Doctors', caption: 'BOOK NOW', image: 'tile_doc', tone: 'doctors', action: onDoctors},
    {name: 'Lab Tests', caption: 'VIEW TESTS', image: 'tile_labs', tone: 'labs', action: onLabTests},
  ];

  return <div className="medicine-discovery">
      <h1 id="medicine-home-heading" tabIndex={-1} className="sr-only">Osudh24: Medicines, Lab Tests &amp; Everyday Care</h1>
      <nav className="medicine-service-tiles" aria-label="Healthcare services">
        {services.map(service => <button key={service.name} type="button" className={`medicine-service-tile medicine-service-${service.tone}`}
          aria-label={service.name} onClick={service.action}>
          <img src={`/mobile-assets/${service.image}.webp`} alt="" width="112" height="112" decoding="async" />
          <span className="medicine-service-title">{service.name}</span>
          <span className="medicine-service-caption">{service.caption}</span>
        </button>)}
      </nav>

      {/* 1. CLEAN PROFESSIONAL SPLIT MEDICINE HERO */}
      <div className="medicine-discovery-container">
        <section className="pro-hero" aria-label="Osudh24 everyday pharmacy">
          <div className="pro-hero-copy">
            <h2 className="pro-hero-title">
              Everyday Medicines,
              <span>
                Delivered to Your <em>Door</em>
              </span>
            </h2>

            <p className="pro-hero-sub">
              Save 18%–60% on genuine medicines, upload prescriptions for quick review, and book doorstep lab tests across West Bengal.
            </p>

            <div className="pro-hero-actions">
              <button type="button" className="pro-hero-btn-primary" onClick={() => onBrowse('Medicines')}>
                Shop Medicines <ArrowRight size={16} />
              </button>
              <button type="button" className="pro-hero-btn-secondary" onClick={onPrescription}>
                <Upload size={15} /> Upload Prescription
              </button>
            </div>

            <div className="pro-hero-facts" aria-label="Service highlights">
              <span><strong>2–4 hr</strong> express delivery</span>
              <i aria-hidden="true" />
              <span><strong>1,000+</strong> lab tests</span>
              <i aria-hidden="true" />
              <span><strong>18%–60%</strong> savings</span>
            </div>
          </div>

          <div className="pro-hero-media">
            <div className="pro-hero-photo-frame">
              <img
                src="/campaign-banners/banner_delivery.jpg"
                alt="Osudh24 delivery executive with genuine medicines parcel"
                className="pro-hero-photo"
              />
            </div>
          </div>
        </section>

        {/* 2. MINIMALIST QUICK ORDER VIA CALL / WHATSAPP */}
        <section className="o24-quick-contact" aria-label="Order via call or WhatsApp">
          <a href={`tel:${SUPPORT_PHONE_RAW}`} className="o24-qc-btn is-call">
            <Phone size={15} aria-hidden="true" />
            <span>Order Via Call</span>
          </a>
          <span className="o24-qc-sep" aria-hidden="true" />
          <a href={SUPPORT_WA_URL} target="_blank" rel="noreferrer" className="o24-qc-btn is-wa">
            <MessageCircle size={15} aria-hidden="true" />
            <span>Order Via WhatsApp</span>
          </a>
        </section>

      <DiscoveryRail title="Shop By Category" navigationLabel="categories" count={categoryTiles.length}>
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

      <DiscoveryRail title="Shop By Health Concerns" navigationLabel="health concerns" count={concerns.length}>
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

      {visibleBrands.length > 0 && <DiscoveryRail title="Featured Brands" navigationLabel="brands" count={visibleBrands.length}>
        {visibleBrands.map(brand => <div role="listitem" key={brand.name} className="medicine-brand-item"><button type="button" onClick={() => onBrand(brand.name)}><span className="medicine-brand-picture" aria-hidden="true">{brand.product ? <ProductVisual key={brand.product.id} product={brand.product} /> : <Package size={38} strokeWidth={1.2} />}</span><strong>{brand.name}</strong></button></div>)}
      </DiscoveryRail>}
    </div>
  </div>;
}
