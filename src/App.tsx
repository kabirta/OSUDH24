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
import '@/components/auth-popup.css';
import { Commerce } from '@/components/commerce';
import { Doctors } from '@/components/doctors';
import { LocationPicker } from '@/components/location-picker';
import { ProductDetails } from '@/components/product-details';
import { MedicineDiscovery, PromoBannersCarousel } from '@/components/medicine-discovery';
import { LabTestsPage } from '@/components/lab-tests-page';
import { AppDownloadBanner } from '@/components/app-download-banner';
import { SiteFooter } from '@/components/site-footer';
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
  const [aboutFocused, setAboutFocused] = useState(false);
  const [labPageOpen, setLabPageOpen] = useState(false);
  const [doctorsPageOpen, setDoctorsPageOpen] = useState(false);
  const [orderBarDismissed, setOrderBarDismissed] = useState(false);
  const catalogVersion = state.catalogVersion ?? JSON.stringify(products);
  const catalogSearch = useCatalogSearch({ query, category: filter, brand, sort, minPrice, maxPrice, availability, version: catalogVersion });
  const brandDirectory = useBrands(catalogVersion, brandQuery);
  const brandDirectoryState = {brands: brandDirectory.brands, total: brandDirectory.total, loading: brandDirectory.loading, error: brandDirectory.error, hasMore: brandDirectory.hasMore};
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const closeProduct = useCallback(() => setSelectedProduct(null), []);
  const [panel, setPanel] = useState<string | null>(null);
  const [authReturn, setAuthReturn] = useState('account');
  const [authTab, setAuthTab] = useState<'login' | 'signup'>('signup');
  const [locationGeneration, setLocationGeneration] = useState(0);
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [couponPrefill, setCouponPrefill] = useState('');
  const [selectedDoctor, setSelectedDoctor] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState('');

  const fileInput = useRef<HTMLInputElement>(null);
  const locationGenerationRef = useRef(0);
  const aboutScrollTimerRef = useRef<number | null>(null);
  const panelRef = useRef<string | null>(null);
  const productRef = useRef<Product | null>(null);
  const userRef = useRef<typeof state.auth.user>(null);
  panelRef.current = panel;
  productRef.current = selectedProduct;
  userRef.current = state.auth.user;

  const locationLabel = state.locationPin ? `PIN ${state.locationPin}` : 'Select WB PIN';
  const count = Object.values(cart).reduce((sum, qty) => sum + qty, 0);
  const requiresSignIn =
    !!panel && ['account', 'doctors', 'prescription'].includes(panel) && !state.auth.user;
  const isSplitAuthModal =
    !!panel && (panel === 'auth' || requiresSignIn) && panel !== 'link-auth';

  // Auto-open welcome Login/Signup popup 10s after opening site (once per visit if signed out)
  const hasSignedInUser = Boolean(state.auth.user);
  useEffect(() => {
    if (loading || hasSignedInUser) return;
    try {
      if (window.sessionStorage.getItem('osudh24_welcome_popup_seen_v2')) return;
    } catch {
      // Ignore storage access errors in restricted browsing modes.
    }
    const timer = window.setTimeout(() => {
      if (userRef.current || panelRef.current || productRef.current) return;
      try {
        window.sessionStorage.setItem('osudh24_welcome_popup_seen_v2', '1');
      } catch {
        // Ignore storage write errors.
      }
      setAuthTab('signup');
      setAuthReturn('account');
      setPanel('auth');
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [loading, hasSignedInUser]);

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
    setAboutFocused(false);
    setLabPageOpen(false);
    setDoctorsPageOpen(false);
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
    if (aboutScrollTimerRef.current !== null) {
      window.clearTimeout(aboutScrollTimerRef.current);
      aboutScrollTimerRef.current = null;
    }
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    setAboutFocused(false);
    setLabPageOpen(false);
    setDoctorsPageOpen(false);
    clearFilters(); setCatalogOpen(false); setHomeScrollRequest(value => value + 1);
  };

  const openLabTestsPage = () => {
    setAboutFocused(false);
    setPanel(null);
    setDoctorsPageOpen(false);
    setCatalogOpen(false);
    setLabPageOpen(true);
    window.scrollTo({top: 0, behavior: reduced ? 'instant' : 'smooth'});
  };

  const browse = (category = 'All') => {
    setAboutFocused(false);
    setLabPageOpen(false);
    setDoctorsPageOpen(false);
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
    setAboutFocused(false);
    setSelectedDoctor(doctorId);
    setSelectedSlot(slot);
    setPanel(null);
    setLabPageOpen(false);
    setCatalogOpen(false);
    setDoctorsPageOpen(true);
    window.scrollTo({top: 0, behavior: reduced ? 'instant' : 'smooth'});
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

  const headerActiveTab = labPageOpen
    ? 'labs'
    : doctorsPageOpen
      ? 'doctors'
      : aboutFocused
        ? 'about'
        : 'medicines';

  return (
    <div className="storefront min-h-screen flex flex-col bg-white text-[#122038]">
      <MedicineHeader categories={CATEGORIES} activeTab={headerActiveTab} showSpotlight={!labPageOpen && !doctorsPageOpen} query={query} result={catalogSearch.result} loading={catalogSearch.loading} error={catalogSearch.error}
        locationLabel={locationLabel} cartCount={count} accountLabel={state.auth.user ? (profile.name || state.auth.user.name || 'Account').split(' ')[0] : 'Login'}
        onQuery={updateQuery} onSearchSubmit={showCatalog} onSearchKeyword={findMedicines} onOpenProduct={openProduct} onHome={goHome} onBrowse={browse}
        onBrowseBrands={browseBrands} onOffers={() => setPanel('offers')} onOrders={() => setPanel('account')}
        onPrescription={() => setPanel('prescription')} onAccount={() => setPanel('account')} onLocation={openLocationModal}
        onHelp={() => setPanel('help')} onDoctors={() => openDoctorBooking(null, '')}
        onLabTests={openLabTestsPage}
        onAbout={() => {
          if (aboutScrollTimerRef.current !== null) window.clearTimeout(aboutScrollTimerRef.current);
          setAboutFocused(true);
          setLabPageOpen(false);
          setDoctorsPageOpen(false);
          setCatalogOpen(false);
          aboutScrollTimerRef.current = window.setTimeout(() => {
            aboutScrollTimerRef.current = null;
            document.getElementById('medicine-about-details')?.scrollIntoView({behavior: reduced ? 'instant' : 'smooth', block: 'start'});
          }, 50);
        }}
        onCart={() => setPanel('cart')} />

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

        {labPageOpen ? (
          <LabTestsPage onBack={goHome} />
        ) : doctorsPageOpen ? (
          <div className="o24-doctors-shell">
            <Doctors
              key={`doctors-page-${selectedDoctor || 'all'}-${selectedSlot}`}
              state={state}
              actions={actions}
              busy={busy}
              initialDoctorId={selectedDoctor}
              initialTime={selectedSlot}
              onBack={goHome}
              onProfile={() => setPanel('account')}
              onRequireSignIn={() => beginLogin('account')}
            />
          </div>
        ) : landing && <>
          <MedicineDiscovery products={products} categories={CATEGORIES} categoryImages={CATEGORY_IMAGES} brands={brandDirectoryState.brands}
            onBrowse={browse} onSearch={findMedicines} onBrand={discoverBrand} onPrescription={() => setPanel('prescription')}
            onDoctors={() => openDoctorBooking(null, '')} onLabTests={openLabTestsPage} onHelp={() => setPanel('help')}
            onOffer={handleBannerCoupon} onOrders={() => setPanel('account')} onLocation={openLocationModal} />
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <MedicineProductShelf title="Featured Products" products={savingsProducts} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onBrowse={() => browse('All')} />
            <PromoBannersCarousel onBrowse={browse} onLabTests={openLabTestsPage} />
            <MedicineProductShelf title="Medicines" products={medicineProducts} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onBrowse={() => browse('Medicines')} />
            <MedicineProductShelf title="Health & Wellness" products={wellnessProducts} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onBrowse={() => browse('All')} />
          </div>
          <AppDownloadBanner />
        </>}

        {/* 6. Popular Medicines & Wellness Grid */}
        {!labPageOpen && !doctorsPageOpen && !landing && <section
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
          <MedicineProductShelf title="Viewed This Visit" products={recentlyViewed} cart={cart} busy={busy} onOpen={openProduct} onAdd={add} onBrand={discoverBrand} onClear={() => setRecentlyViewed([])} />
        </div>}

        <section id="medicine-about-details" className="o24-about-section" aria-label="About Osudh24">
          <div className="o24-about-inner">
            <div className="o24-about-top">
              <div>
                <h2 className="o24-about-title">
                  About <em>Osudh24</em>
                </h2>
                <p className="o24-about-copy">
                  Osudh24 is a modern pharmacy and wellness platform built for families across West Bengal. Order genuine everyday medicines, upload prescriptions for quick review, consult trusted doctors, and book verified diagnostic lab tests with doorstep home sample collection — all in one simple place.
                </p>
                <div className="o24-about-pillars">
                  <div className="o24-about-pillar">
                    <strong>Genuine Medicines</strong>
                    <p>Everyday essentials, diabetes care, vitamins, personal care &amp; health devices.</p>
                  </div>
                  <div className="o24-about-pillar">
                    <strong>1,000+ Lab Tests</strong>
                    <p>22 diagnostic departments with home sample pickup and clear digital reports.</p>
                  </div>
                  <div className="o24-about-pillar">
                    <strong>Doctor &amp; Rx Care</strong>
                    <p>Easy prescription upload and quick access to doctor consultations.</p>
                  </div>
                </div>
              </div>

              <div className="o24-about-news-card">
                <h3>Stay Updated with App News</h3>
                <p>Get Android &amp; iOS app launch updates and offers straight to your inbox.</p>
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
                  className="o24-about-news-form"
                >
                  <label htmlFor="app-news-email">Email address for app news</label>
                  <div className="o24-about-news-row">
                    <input
                      id="app-news-email"
                      name="email"
                      type="email"
                      required
                      maxLength={254}
                      disabled={busy}
                      placeholder="you@example.com"
                      aria-label="Email address for app news"
                    />
                    <button type="submit" disabled={busy}>
                      Subscribe
                    </button>
                  </div>
                </form>
              </div>
            </div>

            <div id="faq" className="o24-about-faqs">
              <h3>Frequently Asked Questions</h3>
              <div className="divide-y divide-slate-200 border-y border-slate-200">
                {FAQS.map(([question, answer]) => (
                  <details key={question} className="group py-4">
                    <summary className="flex items-center justify-between gap-4 cursor-pointer list-none text-[14.5px] font-semibold text-[#122038]">
                      <span>{question}</span>
                      <Plus
                        size={18}
                        className="text-[#3b6fd8] shrink-0 transition-transform duration-150 group-open:rotate-45"
                      />
                    </summary>
                    <p className="mt-2.5 text-sm text-slate-600 leading-relaxed max-w-3xl">{answer}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <SiteFooter
        onHome={goHome}
        onBrowse={browse}
        onDoctors={() => openDoctorBooking(null, '')}
        onLabTests={openLabTestsPage}
        onAbout={() => {
          setLabPageOpen(false);
          setDoctorsPageOpen(false);
          setCatalogOpen(false);
          requestAnimationFrame(() => {
            const details = document.getElementById('medicine-about-details');
            if (details instanceof HTMLDetailsElement) details.open = true;
            document.getElementById('medicine-about-details')?.scrollIntoView({behavior: reduced ? 'instant' : 'smooth', block: 'start'});
          });
        }}
        onPrescription={() => setPanel('prescription')}
        onAccount={() => setPanel('account')}
        onCart={() => setPanel('cart')}
        onOffers={handleBannerCoupon}
        onHelp={() => setPanel('help')}
        onPrivacy={() => setPanel('privacy')}
        onLocation={openLocationModal}
        onBrands={() => browse('All')}
      />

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
                panel === 'cart'
                  ? 'cart-panel'
                  : panel === 'doctors'
                    ? 'doctors-modal'
                    : isSplitAuthModal
                      ? 'o24-auth-modal'
                      : ''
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
                isSplitAuthModal ? (
                  <>
                    <div className="o24-auth-banner" aria-label="18% to 60% Off on All Medicines">
                      <img
                        src="/campaign-banners/banner_family.jpg"
                        alt="Smiling Indian family with Osudh24"
                        className="o24-auth-banner-img"
                      />
                      <span className="o24-auth-banner-scrim" aria-hidden="true" />
                      <div className="o24-auth-brand">
                        <img src="/osudh24-logo.png" alt="Osudh24" width="108" height="36" />
                      </div>
                      <div className="o24-auth-offer">
                        <h3>
                          18% to 60% Off
                          <em>on All Medicines</em>
                        </h3>
                        <p>
                          Order genuine medicines, upload prescriptions easily, and book doorstep lab tests across West Bengal.
                        </p>
                        <div className="o24-auth-perks">
                          <span>2–4 hr delivery</span>
                          <span>Easy Rx upload</span>
                          <span>1,000+ lab tests</span>
                        </div>
                      </div>
                    </div>

                    <div className="o24-auth-body">
                      <div className="o24-auth-tabs" role="tablist" aria-label="Login or Sign up">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={authTab === 'login'}
                          className={authTab === 'login' ? 'is-active' : ''}
                          onClick={() => setAuthTab('login')}
                        >
                          Login
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={authTab === 'signup'}
                          className={authTab === 'signup' ? 'is-active' : ''}
                          onClick={() => setAuthTab('signup')}
                        >
                          Sign Up
                        </button>
                      </div>

                      <AuthPanel
                        key={`login-${panel}-${authTab}`}
                        intent={authTab}
                        state={state}
                        actions={actions}
                        busy={busy}
                        onSuccess={() =>
                          setPanel(panel === 'auth' ? authReturn : panel)
                        }
                        onContinue={() => setPanel(null)}
                      />

                      <p className="o24-auth-footnote">
                        By continuing, you agree to Osudh24&apos;s Privacy &amp; Terms.
                      </p>
                    </div>
                  </>
                ) : (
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
                )
              ) : panel === 'labs' ? (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold text-[#0f2952]">Lab Tests &amp; Home Sample Pickup</h2>
                  <p className="text-sm text-slate-600">Same-day reports from verified diagnostic labs with doorstep sample collection.</p>
                  <div className="space-y-3">
                    {[
                      {name: 'Complete Blood Count (CBC)', price: '₹450', tag: 'Same Day · EDTA'},
                      {name: 'HbA1c (3-Month Blood Sugar)', price: '₹600', tag: 'Same Day · EDTA'},
                      {name: 'Thyroid Profile (T3, T4 & TSH)', price: '₹600', tag: 'Same Day · CLOT'},
                      {name: 'Lipid Profile (Heart Health)', price: '₹750', tag: 'Same Day · CLOT'},
                    ].map(test => (
                      <div key={test.name} className="flex items-center justify-between gap-3 rounded-2xl border border-[#e6ebf2] bg-[#f8fafd] p-4">
                        <div>
                          <div className="text-sm font-bold text-[#0f2952]">{test.name}</div>
                          <div className="text-xs font-medium text-slate-500 mt-0.5">{test.tag}</div>
                        </div>
                        <a
                          href={`https://wa.me/919242427072?text=${encodeURIComponent(`Hello Osudh24, I want to book ${test.name} (${test.price}).`)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 rounded-full bg-[#3b6fd8] px-4 py-2 text-xs font-bold text-white hover:bg-[#2b5bc4]"
                        >
                          Book · {test.price}
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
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
