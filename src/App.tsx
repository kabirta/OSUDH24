import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  MapPin,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { AuthPanel } from '@/components/auth';
import { Commerce } from '@/components/commerce';
import { Doctors } from '@/components/doctors';
import { LocationPicker } from '@/components/location-picker';
import { ProductVisual } from '@/components/product-visual';
import { ProductDetails } from '@/components/product-details';
import { BrandDirectory, SearchFeedback, SearchPagination } from '@/components/catalog-search';
import { useBrands, useCatalogSearch } from '@/lib/use-catalog-search';
import { useBackend } from '@/lib/use-backend';
import type {Product} from '@/lib/types';
import {money, productPricing} from '@/lib/product-display';
import './storefront.css';

const FALLBACK_HERO_PHOTO =
  'https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=1200&q=85';

const CATEGORIES = [
  {
    name: 'Medicines',
    short: 'Medicines',
  },
  {
    name: 'Health & wellness',
    short: 'Health & Wellness',
  },
  {
    name: 'Vitamins & supplements',
    short: 'Vitamins & Supplements',
  },
  {
    name: 'Diabetes care',
    short: 'Diabetes Care',
  },
  {
    name: 'Skin & personal care',
    short: 'Skin & Personal Care',
  },
  {
    name: 'Mother & baby',
    short: 'Mother & Baby',
  },
  {
    name: 'Health devices',
    short: 'Health Devices',
  },
] as const;

const QUICK_SEARCH_CHIPS = [
  { label: 'Daily Multivitamin', term: 'Multivitamin' },
  { label: 'BP Monitor', term: 'blood pressure' },
  { label: 'Gentle Cleanser', term: 'cleanser' },
  { label: 'Aloe Vera Gel', term: 'aloe' },
] as const;

const FAQS = [
  [
    'How do I order with a prescription?',
    'Select Upload prescription and choose a clear JPG, PNG or PDF up to 10 MB. Your file is saved to your local Osudh24 service and is available in your profile. Pharmacist review and live ordering are not available yet.',
  ],
  [
    'Is Osudh24 available in my location?',
    'Demo checkout accepts the 1,131 verified West Bengal PINs in our postal directory. Enter your 6-digit delivery PIN code in the header location selector to check availability. Your delivery-address PIN is checked again at checkout. No payment or delivery takes place.',
  ],
  [
    'Is there a free delivery threshold or welcome coupon?',
    'Demo delivery is free when the subtotal after discounts is ₹499 or more. You can also apply code WELCOME10 in your cart for 10% off your demo order.',
  ],
  [
    'Can I buy prescription medicines without a prescription?',
    'Medicines that require a prescription will require a valid prescription and pharmacist review. This website is currently a design preview and does not dispense medicines.',
  ],
] as const;

function App() {
  const { state, actions, loading, busy, error } = useBackend();
  const { products, doctors, availability, profile, cart } = state;
  const reduced = useReducedMotion();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [brand, setBrand] = useState('');
  const [brandQuery, setBrandQuery] = useState('');
  const catalogVersion = state.catalogVersion ?? JSON.stringify(products);
  const catalogSearch = useCatalogSearch({ query, category: filter, brand, version: catalogVersion });
  const brandDirectory = useBrands(catalogVersion, brandQuery);
  const {key: brandDirectoryKey, ...brandDirectoryState} = brandDirectory;
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const closeProduct = useCallback(() => setSelectedProduct(null), []);
  const [panel, setPanel] = useState<string | null>(null);
  const [authReturn, setAuthReturn] = useState('account');
  const [locationGeneration, setLocationGeneration] = useState(0);
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [couponPrefill, setCouponPrefill] = useState('');
  const [selectedDoctor, setSelectedDoctor] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState('');
  const [pickedSlots, setPickedSlots] = useState<Record<string, string>>({});

  const fileInput = useRef<HTMLInputElement>(null);
  const locationGenerationRef = useRef(0);

  const locationLabel = state.locationPin ? `PIN ${state.locationPin}` : 'Select WB PIN';
  const count = Object.values(cart).reduce((sum, qty) => sum + qty, 0);
  const requiresSignIn =
    !!panel && ['account', 'doctors', 'prescription'].includes(panel) && !state.auth.user;

  useEffect(() => {
    setFile(null);
    if (fileInput.current) fileInput.current.value = '';
  }, [state.auth.user?.id]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(''), 5500);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function perform(action: () => Promise<void>, success?: string) {
    try {
      await action();
      if (success) setNotice(success);
      return true;
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : 'Unable to save changes. Please try again.');
      return false;
    }
  }

  const beginLogin = (destination = 'account') => {
    setAuthReturn(destination);
    setPanel('auth');
  };

  const add = (id: number, delta = 1) => {
    void perform(() => actions.changeCart(id, delta));
  };

  const browse = (category = 'All') => {
    setFilter(category);
    document.getElementById('essentials')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const quickFind = (term: string) => {
    setFilter('All');
    setBrand('');
    setQuery(term);
    document.getElementById('essentials')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const browseBrands = () => {
    const directory = document.getElementById('brand-directory');
    if (directory instanceof HTMLDetailsElement) directory.open = true;
    document.getElementById('brands')?.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'start' });
  };

  const openLocationModal = () => {
    setLocationGeneration(++locationGenerationRef.current);
    setPanel('location');
  };

  const openDoctorBooking = (doctorId: string | null = null, slot = '') => {
    setSelectedDoctor(doctorId);
    setSelectedSlot(slot);
    setPanel('doctors');
  };

  const handleBannerCoupon = () => {
    setCouponPrefill('WELCOME10');
    if (count > 0) {
      setPanel('cart');
      setNotice('WELCOME10 applied in your cart (10% demo savings).');
    } else {
      setNotice('Code WELCOME10 ready. Add any item to your cart for 10% off.');
      browse('All');
    }
  };

  const displayCategory = (type: string) =>
    type === 'Ayurveda & wellness' ? 'Skin & personal care' : type;

  const visibleProducts = catalogSearch.result?.products || [];

  const firstAvailableDate = availability.dates[0] || '';
  const isSlotBooked = (doctorId: string, slot: string) =>
    availability.booked.some(
      b => b.doctorId === doctorId && b.date === firstAvailableDate && b.time === slot,
    );

  return (
    <div className="storefront min-h-screen flex flex-col bg-white text-[#122038]">
      {/* 1. Slim Value-First Top Announcement Bar */}
      <div className="store-announcement">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-[13px] font-medium">
          <div className="flex items-center gap-2">
            <span>
              Free WB demo delivery from <strong className="font-semibold">₹499 after discounts</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={handleBannerCoupon}
            className="store-offer-link"
          >
            <span>Use code WELCOME10 for 10% OFF</span>
          </button>
        </div>
      </div>

      {/* 2. Compact Sticky Header + Persistent Mobile Search */}
      <header className="store-header sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="h-[70px] flex items-center gap-3 lg:gap-5">
            {/* Brand Logo */}
            <a href="#top" aria-label="Osudh24 home" className="shrink-0 flex items-center">
              <img
                src="/osudh24-logo.png"
                alt="Osudh24"
                className="h-11 sm:h-12 w-auto object-contain"
              />
            </a>

            {/* West Bengal Delivery PIN Pill */}
            <button
              type="button"
              onClick={openLocationModal}
              className="store-location shrink-0 flex items-center gap-2 text-left"
            >
              <MapPin size={18} className="text-[#1e40af] shrink-0" />
              <span className="leading-tight">
                <small className="block text-[11px] font-medium text-slate-500">Deliver to</small>
                <b className="block text-xs sm:text-[13px] font-semibold text-[#122038] max-w-[110px] sm:max-w-none truncate">
                  {locationLabel}
                </b>
              </span>
              <ChevronDown size={14} className="text-slate-400 shrink-0" />
            </button>

            {/* Wide Desktop Search Bar */}
            <form
              onSubmit={e => {
                e.preventDefault();
                browse(filter);
              }}
              className="store-search hidden md:flex flex-1 items-center gap-3 px-3.5 h-11"
            >
              <label htmlFor="desktop-product-search" className="store-search-label">Search</label>
              <input
                id="desktop-product-search"
                aria-label="Search medicines and wellness products"
                placeholder="Medicines, brands or compositions"
                maxLength={120}
                value={query}
                onChange={e => setQuery(e.target.value)}
                className="w-full bg-transparent text-sm text-[#122038] placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X size={15} />
                </button>
              )}
            </form>

            {/* Right Actions */}
            <div className="ml-auto flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                aria-label="Open profile"
                onClick={() => setPanel('account')}
                className="inline-flex items-center gap-2 rounded-lg hover:bg-slate-100 text-slate-700 px-2.5 sm:px-3 h-10 text-[13px] font-semibold transition"
              >
                <UserRound size={19} className="text-slate-600" />
                <span className="hidden sm:inline">
                  {state.auth.user
                    ? (profile.name || state.auth.user.name || 'Account').split(' ')[0]
                    : 'Sign in'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setPanel('cart')}
                className="store-cart inline-flex items-center gap-2 h-10 text-[13px] font-semibold"
                aria-label={`Open cart, ${count} ${count === 1 ? 'item' : 'items'}`}
              >
                <ShoppingBag size={18} />
                <span className="hidden sm:inline">Cart</span>
                <span className="store-cart-count">
                  {count}
                </span>
              </button>
            </div>
          </div>

          {/* Persistent Mobile Search Bar (fixes disappearing search below 800px) */}
          <form
            onSubmit={e => {
              e.preventDefault();
              browse(filter);
            }}
            className="md:hidden pb-3"
          >
            <div className="store-search flex items-center gap-3 px-3.5 h-11">
              <label htmlFor="mobile-product-search" className="store-search-label">Search</label>
              <input
                id="mobile-product-search"
                aria-label="Search medicines and wellness essentials"
                placeholder="Medicines, brands or compositions"
                maxLength={120}
                value={query}
                onChange={e => setQuery(e.target.value)}
                className="w-full bg-transparent text-sm text-[#122038] placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </form>

          {/* Clean Sub-Navigation Bar */}
          <nav
            aria-label="Primary categories"
            className="border-t border-slate-100 h-11 flex items-center gap-5 sm:gap-7 overflow-x-auto no-scrollbar text-[13px] font-semibold text-slate-600"
          >
            <button
              type="button"
              onClick={() => browse('All')}
              className={`h-full inline-flex items-center whitespace-nowrap border-b-2 transition ${
                filter === 'All'
                  ? 'border-[#1e40af] text-[#1e40af] font-semibold'
                  : 'border-transparent hover:text-[#1e40af]'
              }`}
            >
              Medicines
            </button>
            <button type="button" onClick={browseBrands} className="h-full inline-flex items-center whitespace-nowrap hover:text-[#1e40af]">Brands</button>
            <button
              type="button"
              onClick={() =>
                document.getElementById('doctors')?.scrollIntoView({ behavior: 'smooth' })
              }
              className="h-full inline-flex items-center whitespace-nowrap border-b-2 border-transparent hover:text-[#1e40af] transition"
            >
              Consult Doctors
            </button>
            <button
              type="button"
              onClick={() => browse('Diabetes care')}
              className={`h-full inline-flex items-center whitespace-nowrap border-b-2 transition ${
                filter === 'Diabetes care'
                  ? 'border-[#1e40af] text-[#1e40af] font-semibold'
                  : 'border-transparent hover:text-[#1e40af]'
              }`}
            >
              Diabetes Care
            </button>
            <button
              type="button"
              onClick={() => browse('Health devices')}
              className={`h-full inline-flex items-center whitespace-nowrap border-b-2 transition ${
                filter === 'Health devices'
                  ? 'border-[#1e40af] text-[#1e40af] font-semibold'
                  : 'border-transparent hover:text-[#1e40af]'
              }`}
            >
              Health Devices
            </button>
            <button
              type="button"
              onClick={() =>
                document.getElementById('about')?.scrollIntoView({ behavior: 'smooth' })
              }
              className="h-full hidden sm:inline-flex items-center whitespace-nowrap border-b-2 border-transparent hover:text-[#1e40af] transition"
            >
              About Osudh24
            </button>
            <button
              type="button"
              onClick={() => setPanel('prescription')}
              className="ml-auto inline-flex items-center rounded-lg border border-[#d3e2f7] text-[#1e40af] px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <span>Upload Rx</span>
            </button>
          </nav>
        </div>
      </header>

      <main id="top" className="flex-1">
        {(loading || error) && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
            <div className="connection-status" role={error ? 'alert' : 'status'}>
              <span>{loading ? 'Loading your Osudh24 store…' : error}</span>
              {error && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void perform(actions.refresh);
                  }}
                >
                  Try again
                </button>
              )}
            </div>
          </div>
        )}

        <section className="store-hero">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="store-hero-layout grid grid-cols-1 lg:grid-cols-12">
              {/* Left Copy Column */}
              <div className="lg:col-span-6">
                <h1>
                  Find medicines by<br />
                  name or composition.
                </h1>

                <p className="store-hero-copy">
                  Browse product details and prices, or keep your prescriptions
                  in your Osudh24 profile.
                </p>

                {/* Quick Search Chips */}
                <div className="store-popular">
                  {QUICK_SEARCH_CHIPS.map(chip => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => quickFind(chip.term)}
                      className="store-search-link"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                {/* Primary Hero CTAs */}
                <div className="store-hero-actions">
                  <button
                    type="button"
                    onClick={() => browse('All')}
                    className="store-button store-button-primary"
                  >
                    <span>Browse medicines</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanel('prescription')}
                    className="store-button store-button-secondary"
                  >
                    <span>Upload prescription</span>
                  </button>
                </div>
              </div>

              {/* Right Modern Hero Visual Frame */}
              <div className="lg:col-span-6">
                <div className="store-hero-photo">
                  <img
                    src={FALLBACK_HERO_PHOTO}
                    alt="Healthcare professional in an illustrative stock photo"
                    width="640"
                    height="400"
                    fetchPriority="high"
                  />
                </div>
              </div>
            </div>

            {/* 4. Quick Action Cards (4-Column Strip) */}
            <div className="store-quick-actions">
              <button
                type="button"
                onClick={() => browse('All')}
                className="store-quick-action"
              >
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-semibold text-[#122038]">Browse products</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    Prices and product details
                  </small>
                </span>
                <ChevronDown size={16} className="-rotate-90" />
              </button>

              <button
                type="button"
                onClick={() => setPanel('prescription')}
                className="store-quick-action"
              >
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-semibold text-[#122038]">Upload Prescription</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    JPG, PNG or PDF, up to 10 MB
                  </small>
                </span>
                <ChevronDown size={16} className="-rotate-90" />
              </button>

              <button
                type="button"
                onClick={() =>
                  document.getElementById('doctors')?.scrollIntoView({ behavior: 'smooth' })
                }
                className="store-quick-action"
              >
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-semibold text-[#122038]">Consult Doctors</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    Fictional profiles, demo slots in IST
                  </small>
                </span>
                <ChevronDown size={16} className="-rotate-90" />
              </button>

              <button
                type="button"
                onClick={openLocationModal}
                className="store-quick-action"
              >
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-semibold text-[#122038]">Check Delivery PIN</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    {state.locationPin ? `Saved: ${state.locationPin}` : '1,131 WB PINs'}
                  </small>
                </span>
                <ChevronDown size={16} className="-rotate-90" />
              </button>
            </div>
          </div>
        </section>

        {/* 5. Shop by Health Category */}
        <section className="store-categories">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="store-section-heading">
              <div>
                <h2 className="text-xl text-[#122038]">
                  Shop by category
                </h2>
              </div>
              <button
                type="button"
                onClick={() => browse('All')}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1e40af] hover:underline shrink-0"
              >
                <span>All products</span>
              </button>
            </div>

            <div className="store-category-list">
              {CATEGORIES.map(cat => {
                const active = filter === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => browse(cat.name)}
                    className="store-category"
                    aria-pressed={active}
                  >
                    {cat.short}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 6. Popular Medicines & Wellness Grid */}
        <section
          id="essentials"
          className="store-catalog scroll-mt-36"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="store-catalog-heading">
              <div>
                <h2>
                  Medicines &amp; wellness
                </h2>
              </div>
              <p>
                Catalog reference · Demo ordering only
              </p>
            </div>

            {/* Category Filter Pills */}
            <div className="store-filters no-scrollbar" aria-label="Filter products by category">
              {['All', ...CATEGORIES.map(c => c.name)].map(catName => {
                const selected = filter === catName;
                return (
                  <button
                    key={catName}
                    type="button"
                    onClick={() => setFilter(catName)}
                    className="store-filter"
                    aria-pressed={selected}
                  >
                    {catName === 'All' ? 'All essentials' : catName}
                  </button>
                );
              })}
            </div>

            <div id="brands" className="scroll-mt-44 mb-6">
              <BrandDirectory key={brandDirectoryKey} {...brandDirectoryState} query={brandQuery} onQuery={setBrandQuery} selected={brand} onSelect={setBrand} onRetry={brandDirectory.retry} onLoadMore={brandDirectory.loadMore} />
            </div>
            <SearchFeedback query={query} result={catalogSearch.result} loading={catalogSearch.loading} error={catalogSearch.error} onRetry={catalogSearch.retry} onSuggestion={setQuery} />
            {query.trim() && (
              <div className="mb-5 flex items-center gap-3 text-sm text-slate-600">
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-[#1e40af] font-semibold hover:underline"
                >
                  Clear search ×
                </button>
              </div>
            )}

            {visibleProducts.length > 0 ? (
              <div className="store-product-grid" aria-busy={catalogSearch.loading}>
                {visibleProducts.map(product => {
                  const {discountPct, savings, mrpOnly, priceUnavailable} = productPricing(product);
                  const qty = cart[product.id] || 0;

                  return (
                    <article
                      key={product.id}
                      className="store-product"
                    >
                      <div>
                        <div className="store-product-photo">
                          {discountPct > 0 && (
                            <span className="store-discount">
                              {discountPct}% OFF
                            </span>
                          )}
                          <button type="button" className="w-full h-full block" aria-label={`View ${product.name} details and images`} onClick={() => setSelectedProduct(product)}><ProductVisual product={product} /></button>
                        </div>

                        <div className="store-product-category">
                          {displayCategory(product.type)}
                        </div>
                        <h3>
                          <button type="button" className="store-product-title" onClick={() => setSelectedProduct(product)}>{product.name}</button>
                        </h3>
                        <p className="mt-1 text-[13px] text-slate-500">{product.size}</p>
                        {product.brand && <button type="button" onClick={() => setBrand(product.brand || '')} className="store-product-brand mt-2 text-xs font-semibold text-[#1e40af] hover:underline">{product.brand}</button>}
                        {!!product.composition?.length && <p className="store-product-composition">{product.composition.join(' + ')}</p>}
                        {product.manufacturer && <p className="mt-1 text-xs text-slate-500">By {product.manufacturer}</p>}
                        <button type="button" className="catalog-view-details" onClick={() => setSelectedProduct(product)}>View details</button>
                        {product.source && <p className="catalog-source-caption">Tata 1mg product reference</p>}
                        {product.orderable === false && <p className="product-stock-pending">Osudh24 stock awaiting review</p>}
                      </div>

                      <div className="store-product-footer">
                        <div>
                          <div className="flex items-baseline gap-1.5">
                            <strong className="store-product-price">
                              {mrpOnly && <span className="text-xs font-medium text-slate-500 mr-1">MRP</span>}{money(product.price)}
                            </strong>
                            {savings > 0 && (
                              <del className="text-xs text-slate-400">
                                {money(product.old)}
                              </del>
                            )}
                          </div>
                        </div>

                        {qty > 0 ? (
                          <div className="quantity">
                            <button
                              type="button"
                              aria-label={`Remove one ${product.name}`}
                              disabled={busy}
                              onClick={() => add(product.id, -1)}
                            >
                              <Minus size={14} />
                            </button>
                            <b>{qty}</b>
                            <button
                              type="button"
                              aria-label={`Add one ${product.name}`}
                              disabled={busy || qty >= 99 || product.orderable === false || priceUnavailable}
                              onClick={() => add(product.id, 1)}
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy || product.orderable === false || priceUnavailable}
                            onClick={() => add(product.id, 1)}
                            className="store-add"
                          >
                            <span>{product.orderable === false || priceUnavailable ? 'Unavailable' : 'Add'}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : loading || catalogSearch.loading ? (
              <div className="store-product-grid" aria-hidden="true">
                {Array.from({length: 4}, (_, index) => (
                  <div className="store-product store-product-placeholder" key={index}>
                    <div className="store-placeholder-photo" />
                    <div className="store-placeholder-line" />
                    <div className="store-placeholder-line short" />
                    <div className="store-placeholder-price" />
                  </div>
                ))}
              </div>
            ) : (
              !loading &&
              !error && !catalogSearch.loading && !catalogSearch.error && catalogSearch.result && (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center max-w-2xl mx-auto">
                  <div className="w-12 h-12 rounded-lg bg-blue-50 text-[#1e40af] flex items-center justify-center mx-auto">
                    <Search size={22} />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-[#122038]">
                    {query.trim()
                      ? 'No matching essentials yet'
                      : `No products listed under ${filter} yet`}
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-600">
                    Upload your prescription directly or browse our full wellness catalog.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setPanel('prescription')}
                      className="store-button store-button-primary"
                    >
                      <span>Upload Prescription</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setFilter('All');
                        setBrand('');
                      }}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[#122038] px-5 py-2.5 text-sm font-semibold transition"
                    >
                      View all essentials
                    </button>
                  </div>
                </div>
              )
            )}
            <SearchPagination loading={catalogSearch.loading} hasMore={catalogSearch.hasMore} onLoadMore={catalogSearch.loadMore} />
          </div>
        </section>

        {/* 7. Split Feature Row — Prescription Upload + Demo Doctor Profiles */}
        <section id="doctors" className="store-service-section">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Left Deep Royal Blue Prescription Card */}
              <div className="store-prescription lg:col-span-5">
                <div className="relative">
                  <h2>
                    Keep your prescriptions<br />
                    in one place.
                  </h2>
                  <p>
                    Save a clear photo or PDF to your profile.
                    Your files are there when you need them again.
                  </p>

                  {/* 3-Step Visual Flow */}
                  <div className="store-prescription-steps">
                    <div>
                      <b>1. Upload</b>
                      <small>JPG, PNG, PDF</small>
                    </div>
                    <div>
                      <b>2. Save</b>
                      <small>To your profile</small>
                    </div>
                    <div>
                      <b>3. Revisit</b>
                      <small>View saved files</small>
                    </div>
                  </div>
                </div>

                <div className="relative mt-6 pt-5 border-t border-white/15 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setPanel('prescription')}
                    className="inline-flex items-center gap-2 rounded-lg bg-white hover:bg-blue-50 text-[#1e40af] px-5 py-3 text-sm font-semibold shadow transition"
                  >
                    <span>Upload prescription</span>
                  </button>
                  <span className="text-xs text-blue-100">Up to 10 MB · Local demo preview</span>
                </div>
              </div>

              {/* Right Doctors Consultation Card */}
              <div className="store-doctors lg:col-span-7 flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#122038] mt-1">
                        Demo doctor appointments
                      </h2>
                      <p className="text-sm text-slate-600 mt-1">
                        Sample profiles speaking English, Hindi &amp; Bengali · Pick an IST slot to
                        book a demo visit.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openDoctorBooking(null, '')}
                      className="inline-flex items-center gap-1 text-sm font-semibold text-[#1e40af] hover:underline shrink-0"
                    >
                      <span>All doctors</span>
                    </button>
                  </div>

                  {/* Doctors Mini-Cards */}
                  <div className="store-doctor-list mt-5 grid grid-cols-1 sm:grid-cols-2">
                    {doctors.slice(0, 4).map(doc => {
                      const chosenSlot = pickedSlots[doc.id] || '';
                      return (
                        <article
                          key={doc.id}
                          className="store-doctor"
                        >
                          <div>
                            <div className="flex items-center gap-3">
                              <div className="store-doctor-avatar">
                                {doc.initials}
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-[#6d28d9]">
                                  {doc.specialty}
                                </div>
                                <h3 className="store-doctor-name text-[15px] font-semibold text-[#122038]">
                                  {doc.name}
                                </h3>
                                <div className="store-doctor-meta">
                                  <span>{doc.experience} yrs</span><span>{doc.languages}</span>
                                </div>
                              </div>
                            </div>

                            {availability.times.length > 0 && (
                              <div className="mt-3 flex flex-wrap gap-1.5">
                                {availability.times.slice(0, 3).map(slot => {
                                  const booked = isSlotBooked(doc.id, slot);
                                  const selected = chosenSlot === slot;
                                  return (
                                    <button
                                      key={slot}
                                      type="button"
                                      disabled={booked}
                                      aria-pressed={selected}
                                      onClick={() =>
                                        setPickedSlots(prev => ({ ...prev, [doc.id]: slot }))
                                      }
                                      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                                        selected
                                          ? 'border-[#1e40af] bg-[#eaf1fb] text-[#1e40af]'
                                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                      }`}
                                    >
                                      {slot}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="mt-4 pt-3 border-t border-slate-200/70 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                              <strong className="text-sm font-semibold text-[#122038]">
                                ₹{doc.fee}
                              </strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => openDoctorBooking(doc.id, chosenSlot)}
                              className="store-doctor-book"
                            >
                              Book Demo Visit
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 8. Care Promise + App Waitlist */}
        <section
          id="about"
          className="store-about"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="store-about-grid grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-5">
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#122038] mt-1.5 leading-snug">
                  About Osudh24
                </h2>
                <p className="mt-3 text-sm sm:text-[15px] text-slate-600 leading-relaxed">
                  We believe looking after your health should feel simple, readable, and
                  dependable. That&apos;s the thought behind every part of Osudh24.
                </p>
                <a
                  href="mailto:care@osudh24.in"
                  className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1e40af] hover:underline"
                >
                  <span>Write to care@osudh24.in</span>
                  <ArrowUpRight size={16} />
                </a>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[
                  {
                    title: 'Thoughtful at every step',
                    text: 'A care-first approach built around clarity and everyday health routines.',
                  },
                  {
                    title: 'West Bengal demo coverage',
                    text: 'Verified PIN coverage across Kolkata, South Bengal & North Bengal.',
                  },
                  {
                    title: 'Real people. Real support.',
                    text: 'Reach our care team whenever you need guidance on an order.',
                  },
                ].map(item => {
                  return (
                    <div
                      key={item.title}
                      className="store-about-point"
                    >
                      <h3 className="text-sm font-semibold text-[#122038]">{item.title}</h3>
                      <p className="mt-1.5 text-[13px] text-slate-600 leading-relaxed">
                        {item.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* App Waitlist Banner */}
            <div className="store-news">
              <div className="relative max-w-xl">
                <h2 className="mt-2 text-2xl sm:text-3xl font-semibold leading-tight">
                  Osudh24 app updates
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  Save your email on the app interest list. App features and launch details are
                  still being planned.
                </p>
              </div>
              <form
                onSubmit={async e => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const email = String(new FormData(form).get('email') || '');
                  if (
                    await perform(
                      () => actions.subscribe(email),
                      'Your email has been added to the app news list.',
                    )
                  ) {
                    form.reset();
                  }
                }}
                className="store-news-form"
              >
                <div className="store-news-field">
                <label htmlFor="app-news-email">Email address for app news</label>
                <input
                  id="app-news-email"
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  disabled={busy}
                  aria-label="Email address for app news"
                />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="store-button store-button-primary"
                >
                  <span>Keep me posted</span>
                </button>
              </form>
            </div>
          </div>
        </section>

        {/* 9. Readable Accordion FAQ */}
        <section id="faq" className="py-12 sm:py-14">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#122038] mt-1 mb-6">
              Common questions
            </h2>

            <div className="divide-y divide-slate-200 border-y border-slate-200">
              {FAQS.map(([question, answer]) => (
                <details key={question} className="group py-4">
                  <summary className="flex items-center justify-between gap-4 cursor-pointer list-none text-[15px] font-semibold text-[#122038]">
                    <span>{question}</span>
                    <Plus
                      size={18}
                      className="text-[#1e40af] shrink-0 transition-transform duration-200 group-open:rotate-45"
                    />
                  </summary>
                  <p className="mt-3 text-sm text-slate-600 leading-relaxed max-w-3xl">{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Modern Footer */}
      <footer className="store-footer">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 pb-10 border-b border-slate-800">
            <div>
              <div className="inline-flex rounded-lg bg-white px-3 py-1.5">
                <img
                  src="/osudh24-logo.png"
                  alt="Osudh24"
                  className="h-9 w-auto object-contain"
                />
              </div>
              <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                Bringing healthcare closer to families across West Bengal.
              </p>
            </div>

            <div className="space-y-2.5 text-sm">
              <h4 className="text-sm font-semibold text-white mb-3">Explore</h4>
              <div>
                <button
                  type="button"
                  onClick={() => browse('All')}
                  className="hover:text-white transition"
                >
                  Medicines &amp; wellness
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => openDoctorBooking(null, '')}
                  className="hover:text-white transition"
                >
                  Consult doctors
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setPanel('prescription')}
                  className="hover:text-white transition"
                >
                  Upload prescription
                </button>
              </div>
              <div>
                <a href="#about" className="hover:text-white transition">
                  Our approach
                </a>
              </div>
            </div>

            <div className="space-y-2.5 text-sm">
              <h4 className="text-sm font-semibold text-white mb-3">We&apos;re here for you</h4>
              <div>
                <a
                  href="mailto:care@osudh24.in"
                  className="inline-flex items-center gap-1 hover:text-white transition"
                >
                  care@osudh24.in <ArrowUpRight size={14} />
                </a>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setPanel('help')}
                  className="hover:text-white transition"
                >
                  Help &amp; support
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setPanel('privacy')}
                  className="hover:text-white transition"
                >
                  Privacy &amp; terms
                </button>
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <h4 className="text-sm text-white">Delivery coverage</h4>
              <span className="text-sm text-slate-300">
                West Bengal PIN directory
              </span>
            </div>
          </div>

          <div className="store-footer-bottom pt-6 flex flex-wrap items-center justify-between gap-3">
            <span>© {new Date().getFullYear()} Osudh24 · Osudh24.in</span>
            <span>Design preview · Sample products &amp; prices · No live orders</span>
          </div>
        </div>
      </footer>

      {/* Modals & Right-Side Slide-Over Care Bag Drawer */}
      {selectedProduct && <ProductDetails key={selectedProduct.id} product={selectedProduct} busy={busy} onClose={closeProduct} onAdd={id => add(id)} />}
      <AnimatePresence>
        {panel && (
          <motion.div
            className={`modal-backdrop ${panel === 'cart' ? 'drawer-backdrop' : ''}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPanel(null)}
          >
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-label={panel}
              className={`modal ${
                panel === 'cart' ? 'cart-panel' : panel === 'doctors' ? 'doctors-modal' : ''
              }`}
              initial={
                reduced
                  ? { opacity: 1 }
                  : panel === 'cart'
                    ? { x: '100%' }
                    : { opacity: 0, y: 24, scale: 0.98 }
              }
              animate={panel === 'cart' ? { x: 0 } : { opacity: 1, y: 0, scale: 1 }}
              exit={
                reduced
                  ? { opacity: 0 }
                  : panel === 'cart'
                    ? { x: '100%' }
                    : { opacity: 0, y: 16, scale: 0.98 }
              }
              transition={{ duration: reduced ? 0 : 0.15, ease: 'easeOut' }}
              onClick={e => e.stopPropagation()}
            >
              <button
                type="button"
                autoFocus
                className="close"
                aria-label="Close dialog"
                onClick={() => setPanel(null)}
              >
                <X />
              </button>

              {['cart', 'account', 'doctors', 'prescription', 'auth', 'link-auth'].includes(
                panel,
              ) &&
              (loading || error) ? (
                <div className="connection-status mt-8" role={error ? 'alert' : 'status'}>
                  {loading ? (
                    'Loading your profile…'
                  ) : (
                    <>
                      <span>{error}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void perform(actions.refresh);
                        }}
                      >
                        Try again
                      </button>
                    </>
                  )}
                </div>
              ) : panel === 'link-auth' && state.auth.user ? (
                <AuthPanel
                  key={`link-auth-${state.auth.user.id}`}
                  mode="link"
                  state={state}
                  actions={actions}
                  busy={busy}
                  onSuccess={() => setPanel('account')}
                  onContinue={() => setPanel('account')}
                />
              ) : panel === 'auth' || requiresSignIn || panel === 'link-auth' ? (
                <AuthPanel
                  key={`login-${panel}`}
                  state={state}
                  actions={actions}
                  busy={busy}
                  onSuccess={() =>
                    setPanel(
                      panel === 'auth' ? authReturn : panel === 'link-auth' ? 'account' : panel,
                    )
                  }
                  onContinue={() => setPanel(null)}
                />
              ) : panel === 'location' ? (
                <LocationPicker
                  key={`${state.auth.user?.id || 'guest'}:${locationGeneration}`}
                  initialPin={state.locationPin}
                  busy={busy || loading || !!error}
                  onSave={selectedPin => perform(
                    () => actions.saveLocation(selectedPin),
                    'Delivery is available in your area. Location saved.',
                  )}
                  onSaved={() => {
                    if (locationGenerationRef.current !== locationGeneration) return;
                    setPanel(current => current === 'location' ? null : current);
                  }}
                />
              ) : panel === 'cart' ? (
                <Commerce
                  key={`cart-${state.auth.user?.id || 'guest'}-${couponPrefill}`}
                  mode="cart"
                  state={state}
                  actions={actions}
                  busy={busy}
                  initialCoupon={couponPrefill}
                  onLogin={() => beginLogin('cart')}
                  onBrowse={() => {
                    setPanel(null);
                    browse('All');
                  }}
                />
              ) : panel === 'prescription' ? (
                <>
                  <h2>Upload your prescription</h2>
                  <p>
                    Choose a clear image or PDF (up to 10 MB), then upload it. Saved prescriptions
                    remain available in your profile.
                  </p>
                  <input
                    ref={fileInput}
                    type="file"
                    hidden
                    accept="image/jpeg,image/png,application/pdf"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (f) {
                        if (f.size > 10 * 1024 * 1024) {
                          setNotice('Please choose a file smaller than 10 MB.');
                          return;
                        }
                        if (!['image/jpeg', 'image/png', 'application/pdf'].includes(f.type)) {
                          setNotice('Please choose a JPG, PNG or PDF.');
                          return;
                        }
                        setFile(f);
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    className="upload-zone"
                    onClick={() => fileInput.current?.click()}
                  >
                    {file ? <Check size={24} /> : <Upload size={24} />}
                    <b>{file?.name || 'Choose prescription file'}</b>
                    <small>
                      {file
                        ? 'Ready to upload. Choose another file to replace it.'
                        : 'JPG, PNG or PDF, maximum 10 MB'}
                    </small>
                  </button>
                  {file && (
                    <div className="mt-4">
                      <button
                        type="button"
                        className="primary w-full"
                        disabled={busy}
                        onClick={async () => {
                          if (
                            await perform(
                              () => actions.uploadPrescription(file),
                              'Prescription uploaded. You can find it in your profile.',
                            )
                          ) {
                            setFile(null);
                            if (fileInput.current) fileInput.current.value = '';
                          }
                        }}
                      >
                        {busy ? 'Uploading…' : 'Upload selected prescription'}{' '}
                      </button>
                      <p className="file-note">
                        Saved to this local service. Pharmacist review is not available.
                      </p>
                    </div>
                  )}
                </>
              ) : panel === 'account' ? (
                <Commerce
                  key={state.auth.user?.id || 'account'}
                  mode="account"
                  state={state}
                  actions={actions}
                  busy={busy}
                  onManageLogin={() => setPanel('link-auth')}
                  onBrowse={() => {
                    setPanel(null);
                    browse('All');
                  }}
                />
              ) : panel === 'doctors' ? (
                <Doctors
                  key={`doctors-${selectedDoctor || 'all'}-${selectedSlot}`}
                  state={state}
                  actions={actions}
                  busy={busy}
                  initialDoctorId={selectedDoctor}
                  initialTime={selectedSlot}
                  onProfile={() => setPanel('account')}
                />
              ) : panel === 'privacy' ? (
                <>
                  <h2>Privacy &amp; preview terms</h2>
                  <p>
                    This local service saves your cart, profile, delivery address, demo orders,
                    appointments, prescriptions and app news signup. Sign in with Google or a
                    verified mobile number to access your saved profile, orders, appointments and
                    prescriptions. Google sign-in is handled by Firebase; SMS verification is
                    handled by MSG91. Using current location is optional: after browser permission,
                    your current coordinates and IP address are sent to BigDataCloud to suggest your
                    area, city and PIN. BigDataCloud uses location and IP signals to improve its
                    geolocation data. Osudh24 does not save GPS coordinates; review your house,
                    street and PIN before saving an address. Product search text is sent to our
                    configured Elasticsearch service to find catalog matches. A browser cookie keeps your session
                    separate from other visitors. You can clear saved profile data and history in
                    Profile. Signing out removes account data from this browser view. No real
                    payments, deliveries or consultations take place. External images and Google
                    Fonts load from external services where used. Sample products and prices are
                    illustrative.
                  </p>
                </>
              ) : (
                <>
                  <h2>We&apos;re here to help.</h2>
                  <p>For questions about Osudh24, email our care team.</p>
                  <a className="primary w-full" href="mailto:care@osudh24.in">
                    care@osudh24.in <ArrowUpRight size={17} />
                  </a>
                  <p className="mt-4">
                    For a medical emergency, contact your local emergency service.
                  </p>
                </>
              )}
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Toast Notification */}
      <AnimatePresence>
        {notice && (
          <motion.div
            className="toast"
            role="status"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice('')}
              aria-label="Dismiss notification"
            >
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;
