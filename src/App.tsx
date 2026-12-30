import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Baby,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Headphones,
  HeartPulse,
  MapPin,
  Minus,
  Pill,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Stethoscope,
  Truck,
  Upload,
  UserRound,
  Video,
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

const FALLBACK_HERO_PHOTO =
  'https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=1200&q=85';

const CATEGORIES = [
  {
    name: 'Medicines',
    short: 'Medicines',
    icon: Pill,
    bg: 'bg-[#EEF4FF]',
    border: 'border-[#CADBF7]',
    iconColor: 'text-[#1E4FA8]',
  },
  {
    name: 'Health & wellness',
    short: 'Health & Wellness',
    icon: HeartPulse,
    bg: 'bg-[#EDF9F2]',
    border: 'border-[#C8EBD7]',
    iconColor: 'text-[#0F8C4A]',
  },
  {
    name: 'Vitamins & supplements',
    short: 'Vitamins & Supplements',
    icon: Pill,
    bg: 'bg-[#FFF5E6]',
    border: 'border-[#FDE3B8]',
    iconColor: 'text-[#C2691C]',
  },
  {
    name: 'Diabetes care',
    short: 'Diabetes Care',
    icon: Activity,
    bg: 'bg-[#EAF4FF]',
    border: 'border-[#CFE4FF]',
    iconColor: 'text-[#1E4FA8]',
  },
  {
    name: 'Skin & personal care',
    short: 'Skin & Personal Care',
    icon: Sparkles,
    bg: 'bg-[#FFF0F3]',
    border: 'border-[#FCD7DF]',
    iconColor: 'text-[#C2416E]',
  },
  {
    name: 'Mother & baby',
    short: 'Mother & Baby',
    icon: Baby,
    bg: 'bg-[#F3EEFF]',
    border: 'border-[#E0D4FC]',
    iconColor: 'text-[#6D28D9]',
  },
  {
    name: 'Health devices',
    short: 'Health Devices',
    icon: HeartPulse,
    bg: 'bg-[#E9F8F6]',
    border: 'border-[#C6ECE7]',
    iconColor: 'text-[#0F766E]',
  },
] as const;

const QUICK_SEARCH_CHIPS = [
  { label: 'Daily Multivitamin', term: 'Multivitamin' },
  { label: 'BP Monitor', term: 'blood pressure' },
  { label: 'Gentle Cleanser', term: 'cleanser' },
  { label: 'Aloe Vera Gel', term: 'aloe' },
] as const;

const DOCTOR_AVATAR_STYLES = [
  'bg-blue-50 text-[#1E4FA8] border-blue-200',
  'bg-emerald-50 text-[#0F8C4A] border-emerald-200',
  'bg-violet-50 text-violet-700 border-violet-200',
  'bg-amber-50 text-amber-700 border-amber-200',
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
    'Demo delivery is free when the subtotal after discounts is ₹499 or more. You can also apply code WELCOME10 in your Care Bag for 10% off your demo order.',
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
      setNotice('WELCOME10 applied in your Care Bag (10% demo savings).');
    } else {
      setNotice('Code WELCOME10 ready — add any item to your bag for 10% off.');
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

  const reveal = {
    initial: reduced ? { opacity: 1, y: 0 } : { opacity: 0, y: 18 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.1 },
    transition: { duration: reduced ? 0 : 0.45, ease: 'easeOut' as const },
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#0F1E36]">
      {/* 1. Slim Value-First Top Announcement Bar */}
      <div className="bg-[#1E4FA8] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-[13px] font-medium">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-300 shrink-0" aria-hidden="true" />
            <span>
              Free WB demo delivery from <strong className="font-bold">₹499 after discounts</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={handleBannerCoupon}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 px-3 py-0.5 text-xs font-semibold transition"
          >
            <span>Use code WELCOME10 for 10% OFF</span>
            <ArrowUpRight size={13} />
          </button>
        </div>
      </div>

      {/* 2. Compact Sticky Header + Persistent Mobile Search */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/90">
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
              className="shrink-0 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 hover:border-blue-300 hover:bg-blue-50/50 px-2.5 sm:px-3.5 py-2 text-left transition"
            >
              <MapPin size={18} className="text-[#1E4FA8] shrink-0" />
              <span className="leading-tight">
                <small className="block text-[11px] font-medium text-slate-500">Deliver to</small>
                <b className="block text-xs sm:text-[13px] font-bold text-[#0F1E36] max-w-[110px] sm:max-w-none truncate">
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
              className="hidden md:flex flex-1 items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-[#1E4FA8] focus-within:ring-2 focus-within:ring-blue-100 px-3.5 h-11 transition"
            >
              <Search size={18} className="text-slate-400 shrink-0" />
              <input
                aria-label="Search medicines and wellness products"
                placeholder="Search medicines, brands or compositions…"
                maxLength={120}
                value={query}
                onChange={e => setQuery(e.target.value)}
                className="w-full bg-transparent text-sm text-[#0F1E36] placeholder:text-slate-400 focus:outline-none"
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
            <div className="ml-auto flex items-center gap-2 sm:gap-2.5 shrink-0">
              <button
                type="button"
                aria-label="Open profile"
                onClick={() => setPanel('account')}
                className="inline-flex items-center gap-2 rounded-xl hover:bg-slate-100 text-slate-700 px-2.5 sm:px-3 h-10 text-[13px] font-semibold transition"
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
                className="inline-flex items-center gap-2 rounded-xl bg-[#1E4FA8] hover:bg-[#173F88] text-white px-3.5 h-10 text-[13px] font-semibold shadow-sm transition"
              >
                <ShoppingBag size={18} />
                <span className="hidden sm:inline">Cart</span>
                <span className="inline-flex items-center justify-center min-w-[20px] h-5 rounded-full bg-white text-[#1E4FA8] text-xs font-extrabold px-1.5">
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
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-[#1E4FA8] px-3.5 h-11">
              <Search size={17} className="text-slate-400 shrink-0" />
              <input
                aria-label="Search medicines and wellness essentials"
                placeholder="Search medicines, brands or compositions…"
                maxLength={120}
                value={query}
                onChange={e => setQuery(e.target.value)}
                className="w-full bg-transparent text-sm text-[#0F1E36] placeholder:text-slate-400 focus:outline-none"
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
                  ? 'border-[#1E4FA8] text-[#1E4FA8] font-bold'
                  : 'border-transparent hover:text-[#1E4FA8]'
              }`}
            >
              Medicines
            </button>
            <button type="button" onClick={() => document.getElementById('brands')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="h-full inline-flex items-center whitespace-nowrap hover:text-[#1E4FA8]">Brands</button>
            <button
              type="button"
              onClick={() =>
                document.getElementById('doctors')?.scrollIntoView({ behavior: 'smooth' })
              }
              className="h-full inline-flex items-center whitespace-nowrap border-b-2 border-transparent hover:text-[#1E4FA8] transition"
            >
              Consult Doctors
            </button>
            <button
              type="button"
              onClick={() => browse('Diabetes care')}
              className={`h-full inline-flex items-center whitespace-nowrap border-b-2 transition ${
                filter === 'Diabetes care'
                  ? 'border-[#1E4FA8] text-[#1E4FA8] font-bold'
                  : 'border-transparent hover:text-[#1E4FA8]'
              }`}
            >
              Diabetes Care
            </button>
            <button
              type="button"
              onClick={() => browse('Health devices')}
              className={`h-full inline-flex items-center whitespace-nowrap border-b-2 transition ${
                filter === 'Health devices'
                  ? 'border-[#1E4FA8] text-[#1E4FA8] font-bold'
                  : 'border-transparent hover:text-[#1E4FA8]'
              }`}
            >
              Health Devices
            </button>
            <button
              type="button"
              onClick={() =>
                document.getElementById('about')?.scrollIntoView({ behavior: 'smooth' })
              }
              className="h-full hidden sm:inline-flex items-center whitespace-nowrap border-b-2 border-transparent hover:text-[#1E4FA8] transition"
            >
              About Osudh24
            </button>
            <button
              type="button"
              onClick={() => setPanel('prescription')}
              className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[#0F8C4A] hover:bg-[#0B703B] text-white px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition"
            >
              <Plus size={14} />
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

        {/* 3. Instant-Load Modern Bento Hero */}
        <section className="bg-gradient-to-b from-[#F3F8FF] via-[#F9FBFF] to-white pt-7 pb-10 sm:pt-10 sm:pb-12">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              {/* Left Copy Column */}
              <div className="lg:col-span-6">
                <div className="inline-flex items-center gap-2 rounded-full bg-[#EAF8F0] border border-[#C6EBD5] px-3.5 py-1.5 text-xs sm:text-[13px] font-semibold text-[#0F8C4A]">
                  <span className="h-2 w-2 rounded-full bg-[#0F8C4A]" aria-hidden="true" />
                  <span>Healthcare design preview · 1,131 West Bengal PINs</span>
                </div>

                <h1 className="mt-4 text-4xl sm:text-5xl lg:text-[54px] font-extrabold tracking-[-0.03em] text-[#0F1E36] leading-[1.1]">
                  Everyday healthcare,
                  <br />
                  designed with{' '}
                  <span className="text-[#1E4FA8] underline decoration-[#0F8C4A]/70 decoration-4 underline-offset-4">
                    care.
                  </span>
                </h1>

                <p className="mt-4 text-[15px] sm:text-base text-slate-600 leading-relaxed max-w-xl">
                  Explore sample wellness products, save prescriptions, and try demo appointments
                  with fictional doctor profiles — designed for families across West Bengal.
                </p>

                {/* Quick Search Chips */}
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-500 mr-0.5">Popular:</span>
                  {QUICK_SEARCH_CHIPS.map(chip => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => quickFind(chip.term)}
                      className="rounded-full bg-white border border-slate-200 hover:border-[#1E4FA8] hover:text-[#1E4FA8] px-3 py-1.5 text-xs font-semibold text-slate-700 transition"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                {/* Primary Hero CTAs */}
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => browse('All')}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E4FA8] hover:bg-[#173F88] text-white px-6 py-3.5 text-sm font-bold shadow-md shadow-blue-900/15 transition"
                  >
                    <span>Explore Medicines</span>
                    <ArrowRight size={17} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanel('prescription')}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-emerald-50 text-[#0F8C4A] border-2 border-[#0F8C4A]/30 hover:border-[#0F8C4A] px-5 py-3.5 text-sm font-bold transition"
                  >
                    <Upload size={17} />
                    <span>Upload Prescription</span>
                  </button>
                </div>

                {/* Trust Signals Row */}
                <div className="mt-6 pt-5 border-t border-slate-200/80 flex flex-wrap items-center gap-x-6 gap-y-2.5 text-[13px] font-semibold text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck size={17} className="text-[#0F8C4A]" />
                    Sample Wellness Products
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 size={17} className="text-[#0F8C4A]" />
                    Prescription Uploads
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Truck size={17} className="text-[#0F8C4A]" />
                    West Bengal PIN Check
                  </span>
                </div>
              </div>

              {/* Right Modern Hero Visual Frame */}
              <div className="lg:col-span-6">
                <div className="relative rounded-3xl overflow-hidden bg-[#DCEBFF] shadow-xl shadow-blue-950/10 border border-white aspect-[4/3] sm:aspect-[16/11] lg:aspect-[4/3]">
                  <img
                    src={FALLBACK_HERO_PHOTO}
                    alt="Healthcare professional in an illustrative stock photo"
                    className="w-full h-full object-cover object-center transition-transform duration-700 hover:scale-[1.03]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0F2C63]/75 via-[#173F88]/15 to-transparent" />

                  {/* Top-Left Frosted Trust Pill */}
                  <div className="absolute top-4 left-4 inline-flex items-center gap-2 rounded-full bg-white/95 backdrop-blur px-3.5 py-2 shadow-md border border-white">
                    <CheckCircle2 size={16} className="text-[#0F8C4A] shrink-0" />
                    <span className="text-xs sm:text-[13px] font-bold text-[#0F1E36]">
                      Save Prescriptions Online
                    </span>
                  </div>

                  {/* Bottom-Right Frosted West Bengal Pill */}
                  <div className="absolute bottom-4 right-4 hidden sm:inline-flex items-center gap-2 rounded-full bg-white/95 backdrop-blur px-3.5 py-2 shadow-md border border-white">
                    <Truck size={15} className="text-[#1E4FA8] shrink-0" />
                    <span className="text-xs font-bold text-[#0F1E36]">West Bengal Demo Coverage</span>
                  </div>

                  {/* Bottom-Left Brand Promise */}
                  <div className="absolute bottom-4 left-4 right-4 sm:right-48 text-white">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                      The Osudh24 Promise
                    </div>
                    <div className="text-lg sm:text-xl font-bold leading-snug mt-0.5">
                      Bringing healthcare closer to you.
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Quick Action Cards (4-Column Strip) */}
            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <button
                type="button"
                onClick={() => browse('All')}
                className="group rounded-2xl border border-slate-200 bg-white hover:border-[#1E4FA8]/50 hover:shadow-md p-4 flex items-center gap-3.5 text-left transition"
              >
                <span className="w-11 h-11 rounded-xl bg-[#EEF4FF] text-[#1E4FA8] flex items-center justify-center shrink-0">
                  <Pill size={21} />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-bold text-[#0F1E36]">Explore Wellness</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    Sample products & demo orders
                  </small>
                </span>
                <ArrowUpRight
                  size={17}
                  className="text-slate-400 group-hover:text-[#1E4FA8] transition shrink-0"
                />
              </button>

              <button
                type="button"
                onClick={() => setPanel('prescription')}
                className="group rounded-2xl border border-slate-200 bg-white hover:border-[#0F8C4A]/50 hover:shadow-md p-4 flex items-center gap-3.5 text-left transition"
              >
                <span className="w-11 h-11 rounded-xl bg-[#ECF8F1] text-[#0F8C4A] flex items-center justify-center shrink-0">
                  <FileText size={21} />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-bold text-[#0F1E36]">Upload Prescription</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    JPG, PNG or PDF · 10 MB
                  </small>
                </span>
                <ArrowUpRight
                  size={17}
                  className="text-slate-400 group-hover:text-[#0F8C4A] transition shrink-0"
                />
              </button>

              <button
                type="button"
                onClick={() =>
                  document.getElementById('doctors')?.scrollIntoView({ behavior: 'smooth' })
                }
                className="group rounded-2xl border border-slate-200 bg-white hover:border-teal-500/50 hover:shadow-md p-4 flex items-center gap-3.5 text-left transition"
              >
                <span className="w-11 h-11 rounded-xl bg-[#E9F8F6] text-[#0F766E] flex items-center justify-center shrink-0">
                  <Stethoscope size={21} />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-bold text-[#0F1E36]">Consult Doctors</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    Fictional profiles · IST demo slots
                  </small>
                </span>
                <ArrowUpRight
                  size={17}
                  className="text-slate-400 group-hover:text-[#0F766E] transition shrink-0"
                />
              </button>

              <button
                type="button"
                onClick={openLocationModal}
                className="group rounded-2xl border border-slate-200 bg-white hover:border-amber-500/50 hover:shadow-md p-4 flex items-center gap-3.5 text-left transition"
              >
                <span className="w-11 h-11 rounded-xl bg-[#FFF6E5] text-[#B45309] flex items-center justify-center shrink-0">
                  <MapPin size={21} />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-sm font-bold text-[#0F1E36]">Check Delivery PIN</b>
                  <small className="block text-xs text-slate-500 mt-0.5">
                    {state.locationPin ? `Saved: ${state.locationPin}` : '1,131 WB PINs'}
                  </small>
                </span>
                <ArrowUpRight
                  size={17}
                  className="text-slate-400 group-hover:text-[#B45309] transition shrink-0"
                />
              </button>
            </div>
          </div>
        </section>

        {/* 5. Shop by Health Category */}
        <motion.section {...reveal} className="py-10 sm:py-12">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex items-end justify-between gap-4 mb-6">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#1E4FA8]">
                  Care for every part of you
                </span>
                <h2 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F1E36] mt-1">
                  Shop by Health Category
                </h2>
              </div>
              <button
                type="button"
                onClick={() => browse('All')}
                className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1E4FA8] hover:underline shrink-0"
              >
                <span>View All</span>
                <ArrowRight size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
              {CATEGORIES.map(cat => {
                const Icon = cat.icon;
                const active = filter === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => browse(cat.name)}
                    className={`group rounded-2xl border p-4 sm:p-5 flex flex-col items-center text-center transition ${cat.bg} ${
                      active
                        ? 'border-[#1E4FA8] ring-2 ring-[#1E4FA8]/20 shadow-sm'
                        : `${cat.border} hover:border-[#1E4FA8]/40 hover:-translate-y-0.5`
                    }`}
                  >
                    <span
                      className={`w-12 h-12 rounded-2xl bg-white/85 shadow-xs flex items-center justify-center mb-3 transition-transform group-hover:scale-105 ${cat.iconColor}`}
                    >
                      <Icon size={24} strokeWidth={1.75} />
                    </span>
                    <b className="text-[13px] sm:text-sm font-bold text-[#0F1E36] leading-snug">
                      {cat.short}
                    </b>
                  </button>
                );
              })}
            </div>
          </div>
        </motion.section>

        {/* 6. Popular Medicines & Wellness Grid */}
        <motion.section
          id="essentials"
          {...reveal}
          viewport={{once: true, amount: 0}}
          className="scroll-mt-36 py-12 bg-[#F7FAFD] border-y border-slate-200/75"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#0F8C4A]">
                  Everyday essentials
                </span>
                <h2 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F1E36] mt-1">
                  Popular Medicines &amp; Wellness
                </h2>
              </div>
              <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-amber-800">
                Catalog reference · Demo ordering only
              </span>
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-4">
              {['All', ...CATEGORIES.map(c => c.name)].map(catName => {
                const selected = filter === catName;
                return (
                  <button
                    key={catName}
                    type="button"
                    onClick={() => setFilter(catName)}
                    className={`whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-semibold border transition ${
                      selected
                        ? 'bg-[#1E4FA8] border-[#1E4FA8] text-white shadow-sm'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-[#1E4FA8]/50 hover:text-[#1E4FA8]'
                    }`}
                  >
                    {catName === 'All' ? 'All essentials' : catName}
                  </button>
                );
              })}
            </div>

            <div id="brands" className="scroll-mt-44 mb-6">
              <BrandDirectory {...brandDirectory} query={brandQuery} onQuery={setBrandQuery} selected={brand} onSelect={setBrand} onRetry={brandDirectory.retry} onLoadMore={brandDirectory.loadMore} />
            </div>
            <SearchFeedback query={query} result={catalogSearch.result} loading={catalogSearch.loading} error={catalogSearch.error} onRetry={catalogSearch.retry} onSuggestion={setQuery} />
            {query.trim() && (
              <div className="mb-5 flex items-center gap-3 text-sm text-slate-600">
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-[#1E4FA8] font-bold hover:underline"
                >
                  Clear search ×
                </button>
              </div>
            )}

            {visibleProducts.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {visibleProducts.map(product => {
                  const {discountPct, savings, mrpOnly, priceUnavailable} = productPricing(product);
                  const qty = cart[product.id] || 0;

                  return (
                    <article
                      key={product.id}
                      className="group rounded-2xl border border-slate-200/90 bg-white hover:border-[#1E4FA8]/40 hover:shadow-lg hover:shadow-blue-950/5 transition p-4 flex flex-col justify-between"
                    >
                      <div>
                        <div className="relative rounded-xl overflow-hidden aspect-[4/3] border border-slate-100">
                          {discountPct > 0 && (
                            <span className="absolute top-2.5 left-2.5 z-10 rounded-full bg-[#0F8C4A] text-white text-xs font-bold px-2.5 py-0.5 shadow-xs">
                              {discountPct}% OFF
                            </span>
                          )}
                          <button type="button" className="w-full h-full block" aria-label={`View ${product.name} details and images`} onClick={() => setSelectedProduct(product)}><ProductVisual product={product} /></button>
                        </div>

                        <div className="mt-3.5 text-xs font-semibold text-[#1E4FA8]">
                          {displayCategory(product.type)}
                        </div>
                        <h3 className="mt-1 text-base font-bold text-[#0F1E36] leading-snug">
                          {product.name}
                        </h3>
                        <p className="mt-1 text-[13px] text-slate-500">{product.size}</p>
                        {product.brand && <button type="button" onClick={() => setBrand(product.brand || '')} className="mt-2 text-xs font-semibold text-[#1E4FA8] hover:underline">{product.brand}</button>}
                        {!!product.composition?.length && <p className="mt-2 text-xs leading-relaxed text-slate-600"><span className="font-semibold">Composition: </span>{product.composition.join(' + ')}</p>}
                        {product.manufacturer && <p className="mt-1 text-xs text-slate-500">By {product.manufacturer}</p>}
                        <button type="button" className="catalog-view-details" onClick={() => setSelectedProduct(product)}>View details <ArrowRight size={13} /></button>
                        {product.source && <p className="catalog-source-caption">Tata 1mg product reference</p>}
                        {product.orderable === false && <p className="product-stock-pending">Osudh24 stock awaiting review</p>}
                      </div>

                      <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-baseline gap-1.5">
                            <strong className="text-lg font-extrabold text-[#0F1E36]">
                              {mrpOnly && <span className="text-xs font-medium text-slate-500 mr-1">MRP</span>}{money(product.price)}
                            </strong>
                            {savings > 0 && (
                              <del className="text-xs text-slate-400">
                                {money(product.old)}
                              </del>
                            )}
                          </div>
                          {savings > 0 && (
                            <div className="text-xs font-semibold text-[#0F8C4A]">
                              Save {money(savings)}
                            </div>
                          )}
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
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1E4FA8] hover:bg-[#173F88] text-white px-4 h-9 text-[13px] font-bold shadow-xs transition disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Plus size={15} />
                            <span>{product.orderable === false || priceUnavailable ? 'Unavailable' : 'Add'}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              !loading &&
              !error && !catalogSearch.loading && !catalogSearch.error && catalogSearch.result && (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center max-w-2xl mx-auto">
                  <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#1E4FA8] flex items-center justify-center mx-auto">
                    <Search size={22} />
                  </div>
                  <h3 className="mt-4 text-lg font-bold text-[#0F1E36]">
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
                      className="inline-flex items-center gap-2 rounded-xl bg-[#0F8C4A] hover:bg-[#0B703B] text-white px-5 py-2.5 text-sm font-bold transition"
                    >
                      <Upload size={16} />
                      <span>Upload Prescription</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setFilter('All');
                        setBrand('');
                      }}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0F1E36] px-5 py-2.5 text-sm font-bold transition"
                    >
                      View all essentials
                    </button>
                  </div>
                </div>
              )
            )}
            <SearchPagination loading={catalogSearch.loading} hasMore={catalogSearch.hasMore} onLoadMore={catalogSearch.loadMore} />
          </div>
        </motion.section>

        {/* 7. Split Feature Row — Prescription Upload + Demo Doctor Profiles */}
        <motion.section id="doctors" {...reveal} className="py-12 sm:py-14">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Left Deep Royal Blue Prescription Card */}
              <div className="lg:col-span-5 rounded-3xl bg-gradient-to-br from-[#163B82] via-[#1E4FA8] to-[#235DC4] text-white p-6 sm:p-8 flex flex-col justify-between relative overflow-hidden shadow-lg shadow-blue-950/10">
                <div
                  className="pointer-events-none absolute -right-14 -bottom-14 w-56 h-56 rounded-full border border-white/15"
                  aria-hidden="true"
                />
                <div className="relative">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-emerald-200">
                    Less hassle · More care
                  </span>
                  <h2 className="mt-3 text-2xl sm:text-[28px] font-extrabold leading-tight">
                    Have a Prescription?
                    <br />
                    Upload &amp; Relax.
                  </h2>
                  <p className="mt-2.5 text-sm text-blue-100 leading-relaxed">
                    Skip searching item by item. Attach a photo or PDF of your prescription and save
                    it directly to your Osudh24 profile.
                  </p>

                  {/* 3-Step Visual Flow */}
                  <div className="mt-6 grid grid-cols-3 gap-2.5">
                    <div className="rounded-2xl bg-white/10 border border-white/15 p-3 text-center">
                      <Upload size={19} className="mx-auto text-emerald-300" />
                      <div className="mt-2 text-xs font-bold">1. Upload</div>
                      <div className="text-[11px] text-blue-100 mt-0.5">JPG, PNG, PDF</div>
                    </div>
                    <div className="rounded-2xl bg-white/10 border border-white/15 p-3 text-center">
                      <ShieldCheck size={19} className="mx-auto text-emerald-300" />
                      <div className="mt-2 text-xs font-bold">2. Save</div>
                      <div className="text-[11px] text-blue-100 mt-0.5">To your profile</div>
                    </div>
                    <div className="rounded-2xl bg-white/10 border border-white/15 p-3 text-center">
                      <Truck size={19} className="mx-auto text-emerald-300" />
                      <div className="mt-2 text-xs font-bold">3. Revisit</div>
                      <div className="text-[11px] text-blue-100 mt-0.5">View saved files</div>
                    </div>
                  </div>
                </div>

                <div className="relative mt-6 pt-5 border-t border-white/15 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setPanel('prescription')}
                    className="inline-flex items-center gap-2 rounded-xl bg-white hover:bg-blue-50 text-[#1E4FA8] px-5 py-3 text-sm font-bold shadow transition"
                  >
                    <Upload size={16} />
                    <span>Upload Now</span>
                  </button>
                  <span className="text-xs text-blue-100">Up to 10 MB · Local demo preview</span>
                </div>
              </div>

              {/* Right Doctors Consultation Card */}
              <div className="lg:col-span-7 rounded-3xl border border-emerald-200/90 bg-white p-6 sm:p-8 flex flex-col justify-between shadow-sm">
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-[#0F8C4A]">
                        Demo Appointment Booking
                      </span>
                      <h2 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F1E36] mt-1">
                        Explore Sample Doctor Profiles
                      </h2>
                      <p className="text-sm text-slate-600 mt-1">
                        Sample profiles speaking English, Hindi &amp; Bengali · Pick an IST slot to
                        book a demo visit.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openDoctorBooking(null, '')}
                      className="inline-flex items-center gap-1 text-sm font-bold text-[#1E4FA8] hover:underline shrink-0"
                    >
                      <span>All Doctors</span>
                      <ArrowRight size={15} />
                    </button>
                  </div>

                  {/* Doctors Mini-Cards */}
                  <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {doctors.slice(0, 4).map((doc, idx) => {
                      const chosenSlot = pickedSlots[doc.id] || '';
                      return (
                        <article
                          key={doc.id}
                          className="rounded-2xl border border-slate-200 bg-[#FAFBFD] hover:border-[#1E4FA8]/40 p-4 flex flex-col justify-between transition"
                        >
                          <div>
                            <div className="flex items-center gap-3">
                              <div
                                className={`w-11 h-11 rounded-full border flex items-center justify-center text-sm font-extrabold shrink-0 ${
                                  DOCTOR_AVATAR_STYLES[idx % DOCTOR_AVATAR_STYLES.length]
                                }`}
                              >
                                {doc.initials}
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-[#0F8C4A]">
                                  {doc.specialty}
                                </div>
                                <h3 className="text-[15px] font-bold text-[#0F1E36] truncate">
                                  {doc.name}
                                </h3>
                                <div className="text-xs text-slate-500 truncate">
                                  {doc.experience} yrs · {doc.languages}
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
                                      onClick={() =>
                                        setPickedSlots(prev => ({ ...prev, [doc.id]: slot }))
                                      }
                                      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                                        selected
                                          ? 'border-[#1E4FA8] bg-[#EEF4FF] text-[#1E4FA8]'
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

                          <div className="mt-3.5 pt-3 border-t border-slate-200/70 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                              <Video size={14} className="text-[#0F8C4A]" />
                              <strong className="text-sm font-extrabold text-[#0F1E36]">
                                ₹{doc.fee}
                              </strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => openDoctorBooking(doc.id, chosenSlot)}
                              className="rounded-xl bg-[#0F8C4A] hover:bg-[#0B703B] text-white px-3.5 py-1.5 text-xs font-bold transition"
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
        </motion.section>

        {/* 8. Care Promise + App Waitlist */}
        <motion.section
          id="about"
          {...reveal}
          className="py-12 bg-[#F7FAFD] border-y border-slate-200/75"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-5">
                <span className="text-xs font-bold uppercase tracking-wider text-[#0F8C4A]">
                  Healthcare with a human touch
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F1E36] mt-1.5 leading-snug">
                  Not just an order.
                  <br />A little peace of mind.
                </h2>
                <p className="mt-3 text-sm sm:text-[15px] text-slate-600 leading-relaxed">
                  We believe looking after your health should feel simple, readable, and
                  dependable. That&apos;s the thought behind every part of Osudh24.
                </p>
                <a
                  href="mailto:care@osudh24.in"
                  className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-[#1E4FA8] hover:underline"
                >
                  <span>Write to care@osudh24.in</span>
                  <ArrowUpRight size={16} />
                </a>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[
                  {
                    icon: ShieldCheck,
                    title: 'Thoughtful at every step',
                    text: 'A care-first approach built around clarity and everyday health routines.',
                  },
                  {
                    icon: Truck,
                    title: 'West Bengal demo coverage',
                    text: 'Verified PIN coverage across Kolkata, South Bengal & North Bengal.',
                  },
                  {
                    icon: Headphones,
                    title: 'Real people. Real support.',
                    text: 'Reach our care team whenever you need guidance on an order.',
                  },
                ].map(item => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="rounded-2xl border border-slate-200 bg-white p-5"
                    >
                      <span className="w-10 h-10 rounded-xl bg-[#ECF8F1] text-[#0F8C4A] flex items-center justify-center">
                        <Icon size={20} />
                      </span>
                      <h3 className="mt-3.5 text-sm font-bold text-[#0F1E36]">{item.title}</h3>
                      <p className="mt-1.5 text-[13px] text-slate-600 leading-relaxed">
                        {item.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* App Waitlist Banner */}
            <div className="rounded-3xl bg-[#1E4FA8] text-white p-6 sm:p-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 relative overflow-hidden">
              <div
                className="pointer-events-none absolute -right-16 -top-24 w-72 h-72 rounded-full border border-white/15"
                aria-hidden="true"
              />
              <div className="relative max-w-xl">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                  Your health, always with you
                </span>
                <h2 className="mt-2 text-2xl sm:text-3xl font-extrabold leading-tight">
                  The Osudh24 mobile app is on its way.
                </h2>
                <p className="mt-2 text-sm text-blue-100">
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
                className="relative w-full lg:w-auto flex flex-col sm:flex-row gap-2.5 bg-white/12 border border-white/25 rounded-2xl p-2"
              >
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  disabled={busy}
                  placeholder="Enter your email address"
                  aria-label="Email address for app news"
                  className="sm:w-64 rounded-xl bg-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-blue-100 focus:outline-none focus:bg-white/15"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white hover:bg-blue-50 text-[#1E4FA8] px-5 py-2.5 text-sm font-bold whitespace-nowrap transition"
                >
                  <span>Keep me posted</span>
                  <ArrowUpRight size={16} />
                </button>
              </form>
            </div>
          </div>
        </motion.section>

        {/* 9. Readable Accordion FAQ */}
        <section id="faq" className="py-12 sm:py-14">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <span className="text-xs font-bold uppercase tracking-wider text-[#1E4FA8]">
              A little clarity
            </span>
            <h2 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F1E36] mt-1 mb-6">
              Good questions. Simple answers.
            </h2>

            <div className="divide-y divide-slate-200 border-y border-slate-200">
              {FAQS.map(([question, answer]) => (
                <details key={question} className="group py-4">
                  <summary className="flex items-center justify-between gap-4 cursor-pointer list-none text-[15px] font-bold text-[#0F1E36]">
                    <span>{question}</span>
                    <Plus
                      size={18}
                      className="text-[#1E4FA8] shrink-0 transition-transform duration-200 group-open:rotate-45"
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
      <footer className="bg-[#0F1E36] text-slate-300">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 pb-10 border-b border-slate-800">
            <div>
              <div className="inline-flex rounded-xl bg-white px-3 py-1.5">
                <img
                  src="/osudh24-logo.png"
                  alt="Osudh24"
                  className="h-9 w-auto object-contain"
                />
              </div>
              <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                Bringing healthcare closer to families across West Bengal.
              </p>
              <span className="block mt-2 text-xs text-slate-400">
                Made with care. For a healthier tomorrow.
              </span>
            </div>

            <div className="space-y-2.5 text-sm">
              <h4 className="text-sm font-bold text-white mb-3">Explore</h4>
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
              <h4 className="text-sm font-bold text-white mb-3">We&apos;re here for you</h4>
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

            <div className="rounded-2xl bg-white/5 border border-white/10 p-5">
              <HeartPulse size={22} className="text-emerald-400" />
              <p className="mt-3 text-base font-bold text-white leading-snug">
                A little care goes a long way.
              </p>
              <span className="mt-2 inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                West Bengal PIN directory
              </span>
            </div>
          </div>

          <div className="pt-6 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <span>© {new Date().getFullYear()} Osudh24 · Osudh24.in</span>
            <span>Design preview · Sample products &amp; prices · No live orders</span>
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Made for your wellbeing
            </span>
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
              transition={{ duration: reduced ? 0 : 0.24, ease: 'easeOut' }}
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
                  <Upload className="modal-icon" />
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
                    <b>{file?.name || 'Click to choose your prescription'}</b>
                    <small>
                      {file
                        ? 'Ready to upload · Click to change'
                        : 'JPG, PNG or PDF · Maximum 10 MB'}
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
                        <Upload size={16} />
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
                  <ShieldCheck className="modal-icon" />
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
                  <Stethoscope className="modal-icon" />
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
            <Check size={18} />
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
