import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowUpRight,
  Check,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { AuthPanel } from '@/components/auth';
import {isMobileLoginPage, MobileLoginPage} from '@/components/mobile-login';
import { Commerce } from '@/components/commerce';
import { Doctors } from '@/components/doctors';
import { LocationPicker } from '@/components/location-picker';
import { ProductDetails } from '@/components/product-details';
import { MedicineDiscovery } from '@/components/medicine-discovery';
import { MedicineHeader } from '@/components/medicine-header';
import { MedicineFilters, type MedicineSort } from '@/components/medicine-filters';
import { MedicineProductCard, MedicineProductShelf } from '@/components/medicine-product-card';
import { BrandDirectory, SearchFeedback, SearchPagination } from '@/components/catalog-search';
import { useBrands, useCatalogSearch } from '@/lib/use-catalog-search';
import { useBackend } from '@/lib/use-backend';
import type {Product} from '@/lib/types';
import {money, productPricing} from '@/lib/product-display';
import './storefront.css';
import './medicine-shopping.css';
import './medicine-reference.css';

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

const CATEGORY_IMAGES: Record<string, string> = {
  'Medicines': '/medicine-categories/medicines.avif',
  'Health & wellness': '/medicine-categories/health-wellness.avif',
  'Vitamins & supplements': '/medicine-categories/vitamins.avif',
  'Diabetes care': '/medicine-categories/diabetes.avif',
  'Skin & personal care': '/medicine-categories/skin-care.avif',
  'Mother & baby': '/medicine-categories/mother-baby.avif',
  'Health devices': '/medicine-categories/health-devices.avif',
  'Stomach care': '/medicine-categories/stomach-care.avif',
  'Cold & cough': '/medicine-categories/cold-cough.avif',
  'Vitamins': '/medicine-categories/vitamins.avif',
  'Skin care': '/medicine-categories/skin-care.avif',
  'Blood pressure': '/medicine-categories/health-devices.avif',
  'First aid': '/medicine-categories/first-aid.avif',
  'Baby care': '/medicine-categories/mother-baby.avif',
};

const FAQS = [
  [
    'How do I upload a prescription?',
    'Upload a JPG, PNG or PDF up to 10 MB. Find saved files in your profile. Pharmacist review and live ordering are not available yet.',
  ],
  [
    'Where is delivery available?',
    'Check a West Bengal PIN using the location selector. Checkout is a demo; no payment or delivery takes place.',
  ],
  [
    'What offers can I try?',
    'Use WELCOME10 for 10% off a demo order. Demo delivery is free from ₹499 after discounts.',
  ],
  [
    'Can I order prescription medicines?',
    'This preview does not dispense medicines. Prescription medicines require a valid prescription and pharmacist review.',
  ],
] as const;

function App() {
  const { state, actions, loading, busy, error } = useBackend();
  const { products, profile, cart } = state;
  const reduced = useReducedMotion();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [brand, setBrand] = useState('');
  const [brandQuery, setBrandQuery] = useState('');
  const [sort, setSort] = useState<MedicineSort>('relevance');
  const [minPrice, setMinPrice] = useState<number>();
  const [maxPrice, setMaxPrice] = useState<number>();
  const [availability, setAvailability] = useState<'all' | 'orderable'>('all');
  const [recentlyViewed, setRecentlyViewed] = useState<Product[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [brandBrowseRequest, setBrandBrowseRequest] = useState(0);
  const [catalogScrollRequest, setCatalogScrollRequest] = useState(0);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [homeScrollRequest, setHomeScrollRequest] = useState(0);
  const [orderBarDismissed, setOrderBarDismissed] = useState(false);
  const catalogVersion = state.catalogVersion ?? JSON.stringify(products);
  const catalogSearch = useCatalogSearch({ query, category: filter, brand, sort, minPrice, maxPrice, availability, version: catalogVersion });
  const brandDirectory = useBrands(catalogVersion, brandQuery);
  const brandDirectoryState = {brands: brandDirectory.brands, total: brandDirectory.total, loading: brandDirectory.loading, error: brandDirectory.error, hasMore: brandDirectory.hasMore};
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

  const fileInput = useRef<HTMLInputElement>(null);
  const locationGenerationRef = useRef(0);

  const locationLabel = state.locationPin ? `PIN ${state.locationPin}` : 'Select WB PIN';
  const count = Object.values(cart).reduce((sum, qty) => sum + qty, 0);
  const requiresSignIn =
    !!panel && ['account', 'doctors', 'prescription'].includes(panel) && !state.auth.user;

  useEffect(() => {
    setFile(null);
    setRecentlyViewed([]);
    if (fileInput.current) fileInput.current.value = '';
  }, [state.auth.user?.id]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(''), 5500);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    if (!brandBrowseRequest) return;
    const directory = document.getElementById('brand-directory');
    if (directory instanceof HTMLDetailsElement) directory.open = true;
    document.getElementById('brands')?.scrollIntoView({behavior: reduced ? 'instant' : 'smooth', block: 'start'});
  }, [brandBrowseRequest, reduced]);

  useEffect(() => {
    if (!catalogScrollRequest) return;
    document.getElementById('medicine-catalog-heading')?.focus({preventScroll: true});
    window.scrollTo({top: 0, behavior: reduced ? 'instant' : 'smooth'});
  }, [catalogScrollRequest, reduced]);

  useEffect(() => {
    if (!homeScrollRequest) return;
    document.getElementById('medicine-home-heading')?.focus({preventScroll: true});
    window.scrollTo({top: 0, behavior: reduced ? 'instant' : 'smooth'});
  }, [homeScrollRequest, reduced]);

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

  const showCatalog = () => {
    setCatalogOpen(true);
    setCatalogScrollRequest(value => value + 1);
  };

  const updateQuery = (value: string) => {
    if (value.trim()) {
      setSort('relevance'); setMinPrice(undefined); setMaxPrice(undefined); setAvailability('all');
      setCatalogOpen(true);
    }
    setQuery(value);
  };

  const clearFilters = () => {
    setQuery(''); setFilter('All'); setBrand(''); setBrandQuery('');
    setSort('relevance'); setMinPrice(undefined); setMaxPrice(undefined); setAvailability('all');
  };

  const goHome = () => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    clearFilters(); setCatalogOpen(false); setHomeScrollRequest(value => value + 1);
  };

  const browse = (category = 'All') => {
    clearFilters(); setFilter(category); showCatalog();
  };

  const findMedicines = (value: string) => {
    clearFilters(); updateQuery(value); showCatalog();
  };

  const selectBrand = (value: string) => {
    setBrand(value); showCatalog();
  };

  const discoverBrand = (value: string) => {
    clearFilters(); setBrand(value); showCatalog();
  };

  const openProduct = (product: Product) => {
    setSelectedProduct(product);
    setRecentlyViewed(previous => [product, ...previous.filter(item => item.id !== product.id)].slice(0, 6));
  };

  const browseBrands = () => {
    setCatalogOpen(true);
    setFiltersOpen(true);
    setBrandBrowseRequest(value => value + 1);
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
      setPanel(null);
      setNotice('Code WELCOME10 ready. Add any item to your cart for 10% off.');
      browse('All');
    }
  };

  const visibleProducts = catalogSearch.result?.products || [];
  const filterCount = Number(filter !== 'All') + Number(!!brand) + Number(minPrice !== undefined || maxPrice !== undefined) + Number(availability !== 'all');
  const savingsProducts = products.filter(product => productPricing(product).savings > 0).slice(0, 8);
  const medicineProducts = products.filter(product => product.type === 'Medicines').slice(8, 16);
  const wellnessProducts = products.filter(product => product.type !== 'Medicines').slice(0, 8);
  const cartProducts = products.filter(product => cart[product.id] > 0);
  const cartPricingKnown = cartProducts.reduce((sum, product) => sum + cart[product.id], 0) === count && cartProducts.every(product => product.price !== null);
  const cartSubtotal = cartProducts.reduce((sum, product) => sum + Math.round((product.price || 0) * 100) * cart[product.id], 0) / 100;
  const landing = !catalogOpen;
  const CatalogTitle = landing ? 'h2' : 'h1';

  if (isMobileLoginPage()) return <MobileLoginPage state={state} actions={actions} loading={loading} busy={busy} error={error} />;

  return (
    <div className="storefront min-h-screen flex flex-col bg-white text-[#122038]">
      <MedicineHeader categories={CATEGORIES} query={query} result={catalogSearch.result} loading={catalogSearch.loading} error={catalogSearch.error}
        locationLabel={locationLabel} cartCount={count} accountLabel={state.auth.user ? (profile.name || state.auth.user.name || 'Account').split(' ')[0] : 'Login | Signup'}
        onQuery={updateQuery} onSearchSubmit={showCatalog} onOpenProduct={openProduct} onHome={goHome} onBrowse={browse}
        onBrowseBrands={browseBrands} onOffers={() => setPanel('offers')} onOrders={() => setPanel('account')}
        onPrescription={() => setPanel('prescription')} onAccount={() => setPanel('account')} onLocation={openLocationModal}
        onHelp={() => setPanel('help')} onDoctors={() => openDoctorBooking(null, '')} onCart={() => setPanel('cart')} />

      <main id="top" className="flex-1">
        {((loading && !landing) || error) && (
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

        {landing && <>
          <MedicineDiscovery products={products} categories={CATEGORIES} categoryImages={CATEGORY_IMAGES} brands={brandDirectoryState.brands}
            onBrowse={browse} onSearch={findMedicines} onBrand={discoverBrand} onPrescription={() => setPanel('prescription')}
            onOffer={handleBannerCoupon} onOrders={() => setPanel('account')} onLocation={openLocationModal} />
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <MedicineProductShelf title="Featured products" products={savingsProducts} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onBrowse={() => browse('All')} />
            <MedicineProductShelf title="Medicines" products={medicineProducts} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onBrowse={() => browse('Medicines')} />
            <MedicineProductShelf title="Health & wellness" products={wellnessProducts} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onBrowse={() => browse('All')} />
          </div>
        </>}

        {/* 6. Popular Medicines & Wellness Grid */}
        {!landing && <section
          id="essentials"
          className="store-catalog scroll-mt-36"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <nav className="medicine-breadcrumb" aria-label="Breadcrumb"><a href="#top" onClick={event => { event.preventDefault(); goHome(); }}>Home</a><span>/</span><span>Medicines</span>{filter !== 'All' && filter !== 'Medicines' && <><span>/</span><span>{filter}</span></>}</nav>
            <div className="medicine-catalog-layout">
              <MedicineFilters categories={CATEGORIES} category={filter} onCategory={setFilter}
                minPrice={minPrice} maxPrice={maxPrice} onPrice={(minimum, maximum) => {setMinPrice(minimum); setMaxPrice(maximum);}}
                availability={availability} onAvailability={setAvailability} searching={!!query.trim()} onClearSearch={() => updateQuery('')}
                activeCount={filterCount} onReset={clearFilters} open={filtersOpen} onOpenChange={setFiltersOpen}
                brands={<div id="brands" className="store-brand-directory scroll-mt-44">
                  <BrandDirectory {...brandDirectoryState} query={brandQuery} onQuery={setBrandQuery} selected={brand} onSelect={selectBrand} onRetry={brandDirectory.retry} onLoadMore={brandDirectory.loadMore} />
                </div>} />
              <div className="medicine-catalog-results">
                <div className="medicine-results-toolbar">
                  <div className="medicine-results-title"><CatalogTitle id="medicine-catalog-heading" tabIndex={-1}>{query.trim() ? 'Search results' : brand || (filter === 'All' ? 'All medicines & care' : filter)}</CatalogTitle>
                    {catalogSearch.result && !catalogSearch.loading && <p>{catalogSearch.result.total.toLocaleString('en-IN')} products</p>}
                  </div>
                  <label className="medicine-sort">Sort by<select aria-label="Sort products" value={sort} disabled={!!query.trim()} onChange={event => setSort(event.target.value as MedicineSort)}>
                    <option value="relevance">{query.trim() ? 'Relevance' : 'Catalog order'}</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option><option value="discount-desc">Highest discount</option><option value="name-asc">Name: A to Z</option>
                  </select></label>
                </div>
                {query.trim() && <p className="medicine-search-sort-note"><button type="button" onClick={() => updateQuery('')}>Clear search</button> to change sorting.</p>}
                {(query.trim() || filterCount > 0 || sort !== 'relevance') && <div className="medicine-active-filters" aria-label="Active filters">
                  {query.trim() && <button type="button" onClick={() => updateQuery('')} aria-label="Clear search">{query}<X size={14} /></button>}
                  {filter !== 'All' && <button type="button" onClick={() => setFilter('All')} aria-label="Clear category filter">{filter}<X size={14} /></button>}
                  {brand && <button type="button" onClick={() => setBrand('')} aria-label="Remove selected brand">{brand}<X size={14} /></button>}
                  {(minPrice !== undefined || maxPrice !== undefined) && <button type="button" onClick={() => {setMinPrice(undefined);setMaxPrice(undefined);}} aria-label="Clear price range">{minPrice === undefined ? `Up to ${money(maxPrice ?? 0)}` : maxPrice === undefined ? `${money(minPrice)} and above` : `${money(minPrice)} – ${money(maxPrice)}`}<X size={14} /></button>}
                  {availability !== 'all' && <button type="button" onClick={() => setAvailability('all')}>Available to order<X size={14} /></button>}
                  <button type="button" onClick={clearFilters}>Clear all</button>
                </div>}
                <SearchFeedback query={query} result={query.trim() ? catalogSearch.result : null} loading={catalogSearch.loading} error={catalogSearch.error} onRetry={catalogSearch.retry} onSuggestion={updateQuery} />

            {visibleProducts.length > 0 ? (
              <div className="store-product-grid" aria-busy={catalogSearch.loading}>
                {visibleProducts.map(product => <MedicineProductCard key={product.id} product={product} busy={busy} quantity={cart[product.id] || 0}
                  onOpen={openProduct} onAdd={add} onBrand={selectBrand} showComposition={!!query.trim()} />)}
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
                      onClick={clearFilters}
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
            </div>
          </div>
        </section>}

        {recentlyViewed.length > 0 && <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <MedicineProductShelf title="Viewed this visit" products={recentlyViewed} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onClear={() => setRecentlyViewed([])} />
        </div>}

        <details id="medicine-about-details" className="medicine-about-details">
        <summary>About Osudh24</summary>
        {/* About and app news */}
        <section
          id="about"
          className="store-about"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="store-about-grid">
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#122038] mt-1.5 leading-snug">
                  About Osudh24
                </h2>
                <p className="mt-3 text-sm sm:text-[15px] text-slate-600 leading-relaxed">
                  Medicines and wellness for West Bengal.
                </p>
                <a
                  href="mailto:care@osudh24.in"
                  className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1e40af] hover:underline"
                >
                  <span>care@osudh24.in</span>
                  <ArrowUpRight size={16} />
                </a>
              </div>

              <details className="store-news">
                <summary>App news</summary>
                <div className="store-news-content">
                  <p className="text-sm text-slate-600">Get app updates by email. Launch details are still being planned.</p>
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
                    <button type="submit" disabled={busy} className="store-button store-button-primary">
                      <span>Subscribe</span>
                    </button>
                  </form>
                </div>
              </details>
            </div>
          </div>
        </section>

        {/* 9. Readable Accordion FAQ */}
        <section id="faq" className="py-12 sm:py-14">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#122038] mt-1 mb-6">
              Questions
            </h2>

            <div className="divide-y divide-slate-200 border-y border-slate-200">
              {FAQS.map(([question, answer]) => (
                <details key={question} className="group py-4">
                  <summary className="flex items-center justify-between gap-4 cursor-pointer list-none text-[15px] font-semibold text-[#122038]">
                    <span>{question}</span>
                    <Plus
                      size={18}
                      className="text-[#1e40af] shrink-0 transition-transform duration-150 group-open:rotate-45"
                    />
                  </summary>
                  <p className="mt-3 text-sm text-slate-600 leading-relaxed max-w-3xl">{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
        </details>
      </main>

      {/* Footer */}
      <footer className="store-footer">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pb-6 border-b border-white/15">
            <div>
              <div className="inline-flex rounded-lg bg-white px-3 py-1.5">
                <img
                  src="/osudh24-logo.png"
                  alt="Osudh24"
                  className="h-9 w-auto object-contain"
                />
              </div>
            </div>

            <div className="space-y-2.5 text-sm">
              <h4 className="text-sm font-semibold text-white mb-3">Explore</h4>
              <div>
                <button
                  type="button"
                  onClick={() => browse('All')}
                  className="hover:text-white transition"
                >
                  Medicines
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => openDoctorBooking(null, '')}
                  className="hover:text-white transition"
                >
                  Demo appointments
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
                <a href="#about" onClick={() => {const details = document.getElementById('medicine-about-details'); if (details instanceof HTMLDetailsElement) details.open = true;}} className="hover:text-white transition">
                  About
                </a>
              </div>
            </div>

            <div className="space-y-2.5 text-sm">
              <h4 className="text-sm font-semibold text-white mb-3">Help</h4>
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
          </div>

          <div className="store-footer-bottom pt-6 flex flex-wrap items-center justify-between gap-3">
            <span>© {new Date().getFullYear()} Osudh24</span>
            <span>Demo only. No payments or deliveries.</span>
          </div>
        </div>
      </footer>

      {(count > 0 || !orderBarDismissed) && !panel && !selectedProduct && <div className="medicine-orderbar" aria-label={count > 0 ? 'Cart summary' : 'Order medicines'}>
        <div className="medicine-orderbar-title"><Upload size={28} /><b>Order medicines</b><span>{count > 0 ? `${count} ${count === 1 ? 'item' : 'items'}${cartPricingKnown ? ` · ${money(cartSubtotal)}` : ''}` : 'Upload a prescription or browse your catalog'}</span></div>
        <button type="button" className="medicine-orderbar-secondary" onClick={() => browse('All')}>Browse medicines</button>
        <button type="button" className="medicine-orderbar-primary" onClick={() => setPanel(count > 0 ? 'cart' : 'prescription')}>{count > 0 ? 'View cart' : 'Upload prescription'}</button>
        {count === 0 && <button type="button" className="medicine-orderbar-close" aria-label="Close ordering bar" onClick={() => setOrderBarDismissed(true)}><X size={21} /></button>}
      </div>}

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
              ) : panel === 'offers' ? (
                <>
                  <h2>Offers</h2><p>Save 10% with your welcome code.</p>
                  <div className="medicine-offer-code">WELCOME10</div>
                  <button type="button" className="primary w-full" onClick={handleBannerCoupon}>Apply in cart</button>
                </>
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
