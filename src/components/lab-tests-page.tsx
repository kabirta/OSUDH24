import {useEffect, useId, useMemo, useState} from 'react';
import {
  ArrowLeft,
  CalendarCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Droplets,
  FileCheck2,
  FlaskConical,
  MessageCircle,
  PackageCheck,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  TestTubes,
  Upload,
  X,
} from 'lucide-react';
import labDataRaw from '@/data/labData.json';
import './lab-tests-page.css';

type LabCategoryTuple = [string, string, string, string, string];
type LabRecordTuple = [string, string, number, number, string, number];
type SortMode = 'featured' | 'az' | 'price_asc' | 'price_desc';

const raw = labDataRaw as unknown as {
  categories: LabCategoryTuple[];
  records: LabRecordTuple[];
};

const LAB_CATEGORIES = raw.categories;
const LAB_CATALOG = raw.records;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const QUICK_TERMS = ['CBC', 'HbA1c', 'Thyroid', 'Vitamin D', 'Lipid', 'KFT'];
const SUPPORT_PHONE_RAW = '+919242427072';
const SUPPORT_PHONE_DISPLAY = '+91 92424 27072';
const SUPPORT_WA_NUMBER = '919242427072';

const HERO_LAB_BANNERS = [
  {
    id: 'S0240',
    img: '/lab-banners/lab_banner_cbc.jpg',
    bg: '#0b1f54',
    scrim: 'linear-gradient(90deg, rgba(7,22,64,0.92) 0%, rgba(11,31,84,0.52) 48%, rgba(11,31,84,0) 76%)',
    dot: '#38bdf8',
    badge: 'MOST BOOKED · SAME DAY REPORT',
    titleLead: 'Complete Blood',
    titleItalic: 'Count · CBC',
    desc: 'Comprehensive immunity, infection, haemoglobin & fatigue screening with EDTA home pickup.',
    ctaBg: '#3b6fd8',
    ctaColor: '#ffffff',
  },
  {
    id: 'S0443',
    img: '/lab-banners/lab_banner_hba1c.jpg',
    bg: '#172554',
    scrim: 'linear-gradient(90deg, rgba(18,22,52,0.92) 0%, rgba(23,37,84,0.50) 48%, rgba(67,26,12,0) 76%)',
    dot: '#93b4f5',
    badge: 'DIABETES CARE · SAME DAY REPORT',
    titleLead: '3-Month Sugar',
    titleItalic: 'Check · HbA1c',
    desc: 'Accurate glycosylated haemoglobin average glucose insight — no fasting required.',
    ctaBg: '#3b6fd8',
    ctaColor: '#ffffff',
  },
  {
    id: 'S0851',
    img: '/lab-banners/lab_banner_thyroid.jpg',
    bg: '#082f49',
    scrim: 'linear-gradient(90deg, rgba(6,36,54,0.92) 0%, rgba(8,47,73,0.48) 48%, rgba(15,76,92,0) 76%)',
    dot: '#5eead4',
    badge: 'METABOLISM · SAME DAY REPORT',
    titleLead: 'Thyroid Profile',
    titleItalic: 'T3, T4 & TSH',
    desc: 'Ultrasensitive 3rd-generation hormone panel for energy, weight & mood balance.',
    ctaBg: '#ffffff',
    ctaColor: '#0f4c5c',
  },
];

const POPULAR_RAIL_IDS = ['S0240', 'S0443', 'S0851', 'S0604', 'S0597', 'S0575', 'S0995', 'S0202'];

function needsFasting(name: string): boolean {
  const nl = name.toLowerCase();
  return (
    nl.includes('fasting') ||
    nl.includes('lipid') ||
    nl.includes('triglyceride') ||
    nl.includes('whole body') ||
    nl.includes('master health') ||
    nl.includes('insulin') ||
    nl.includes('homa') ||
    nl.includes('diabetic')
  );
}

function fmtDays(days: number): string {
  if (days === 0) return 'Same Day';
  if (days === 1) return '1 Day';
  return `${days} Days`;
}

const COOL_ACCENT_MAP: Record<string, string> = {
  '#f97316': '#3b6fd8',
  '#ea580c': '#2b5bc4',
  '#d97706': '#0f766e',
  '#a16207': '#475569',
  '#dc2626': '#1d4ed8',
  '#e11d48': '#4f46e5',
  '#b91c1c': '#334155',
  '#db2777': '#6d28d9',
};

function coolCatColor(hex: string): string {
  return COOL_ACCENT_MAP[hex.toLowerCase()] || hex;
}

function fmtInr(amount: number): string {
  return Number(amount || 0).toLocaleString('en-IN');
}

export function LabTestsPage({onBack}: {onBack: () => void}) {
  const [heroIdx, setHeroIdx] = useState(0);
  const heroId = useId();
  const [query, setQuery] = useState('');
  const [selectedCat, setSelectedCat] = useState<number | 'all'>('all');
  const [showAllPage, setShowAllPage] = useState(false);
  const [sameDayOnly, setSameDayOnly] = useState(false);
  const [letter, setLetter] = useState('');
  const [sort, setSort] = useState<SortMode>('featured');
  const [limit, setLimit] = useState(36);
  const [basket, setBasket] = useState<string[]>([]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const iv = window.setInterval(() => setHeroIdx(v => (v + 1) % HERO_LAB_BANNERS.length), 5200);
    return () => window.clearInterval(iv);
  }, []);

  const counts = useMemo(() => {
    const arr = new Array(LAB_CATEGORIES.length).fill(0);
    for (const r of LAB_CATALOG) arr[r[2]] = (arr[r[2]] || 0) + 1;
    return arr;
  }, []);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    let list = LAB_CATALOG.filter(r => {
      if (selectedCat !== 'all' && r[2] !== selectedCat) return false;
      if (sameDayOnly && r[5] !== 0) return false;
      if (!q && letter && r[1][0].toUpperCase() !== letter) return false;
      if (q) {
        const catName = (LAB_CATEGORIES[r[2]]?.[0] || '').toLowerCase();
        const vial = (r[4] || '').toLowerCase();
        const code = r[0].toLowerCase();
        if (
          !r[1].toLowerCase().includes(q) &&
          !catName.includes(q) &&
          !vial.includes(q) &&
          !code.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    if (sort === 'az') list = list.slice().sort((a, b) => a[1].localeCompare(b[1]));
    else if (sort === 'price_asc') list = list.slice().sort((a, b) => a[3] - b[3] || a[1].localeCompare(b[1]));
    else if (sort === 'price_desc') list = list.slice().sort((a, b) => b[3] - a[3] || a[1].localeCompare(b[1]));
    else list = list.slice().sort((a, b) => a[5] - b[5] || a[1].localeCompare(b[1]));
    return list;
  }, [selectedCat, sameDayOnly, letter, q, sort]);

  const shown = filtered.slice(0, limit);
  const remaining = filtered.length - shown.length;
  const activeCat = selectedCat === 'all' ? null : LAB_CATEGORIES[selectedCat];
  const basketItems = useMemo(
    () => basket.map(id => LAB_CATALOG.find(r => r[0] === id)).filter((x): x is LabRecordTuple => !!x),
    [basket],
  );
  const basketTotal = basketItems.reduce((sum, r) => sum + r[3], 0);
  const detailRec = detailId ? LAB_CATALOG.find(r => r[0] === detailId) || null : null;

  function toggleBasket(id: string) {
    setBasket(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }

  function resetFilters() {
    setQuery('');
    setSameDayOnly(false);
    setLetter('');
    setSort('featured');
    setLimit(selectedCat === 'all' ? 36 : 200);
  }

  function backToLabHome() {
    setShowAllPage(false);
    setQuery('');
    setSelectedCat('all');
    setSameDayOnly(false);
    setLetter('');
    setSort('featured');
    setLimit(36);
    window.scrollTo({top: 0, behavior: 'smooth'});
  }

  const popularRail = useMemo(
    () => POPULAR_RAIL_IDS.map(id => LAB_CATALOG.find(r => r[0] === id)).filter((x): x is LabRecordTuple => !!x),
    [],
  );

  function openCategoryPage(cat: number | 'all') {
    setQuery('');
    setSelectedCat(cat);
    setShowAllPage(true);
    setSameDayOnly(false);
    setLetter('');
    setSort('featured');
    setLimit(cat === 'all' ? 36 : 200);
    window.scrollTo({top: 0, behavior: 'smooth'});
  }

  const isCategoryPage = showAllPage || selectedCat !== 'all' || q.length > 0;

  function bookBasketWhatsApp() {
    const lines = basketItems.map(r => `• ${r[1]} (₹${fmtInr(r[3])})`).join('\n');
    const msg = encodeURIComponent(
      `Hello Osudh24 Diagnostics, I would like to book the following lab tests:\n${lines}\n\nEstimated Total: ₹${fmtInr(basketTotal)}\nPlease confirm the next home sample pickup slot.`,
    );
    window.open(`https://wa.me/${SUPPORT_WA_NUMBER}?text=${msg}`, '_blank', 'noopener,noreferrer');
  }

  const activeHero = HERO_LAB_BANNERS[heroIdx];
  const activeHeroRec = LAB_CATALOG.find(r => r[0] === activeHero.id);
  const activeHeroPrice = activeHeroRec ? activeHeroRec[3] : 450;
  const activeHeroAdded = basket.includes(activeHero.id);

  return (
    <div className="diag-page">
      {/* Full-Width 3-Banner Lab Tests Hero Carousel (Overview Page Only) */}
      {!isCategoryPage && (
        <div className="diag-wrap diag-hero-section">
          <section className="diag-hero-carousel" aria-roledescription="carousel" aria-label="Popular diagnostic tests">
            <div
              id={heroId}
              className="diag-hero-slide"
              style={{background: activeHero.bg}}
              role="group"
              aria-roledescription="slide"
              aria-label={`${heroIdx + 1} of ${HERO_LAB_BANNERS.length}`}
              aria-live="polite"
              onClick={() => setDetailId(activeHero.id)}
            >
              <img src={activeHero.img} alt="" className="diag-hero-img" />
              <span className="diag-hero-scrim" style={{background: activeHero.scrim}} aria-hidden="true" />
              <div className="diag-hero-copy">
                <h1 className="diag-hero-title">
                  {activeHero.titleLead} <em>{activeHero.titleItalic}</em>
                </h1>
                <p className="diag-hero-desc">{activeHero.desc}</p>
                <div className="diag-hero-cta-row">
                  <div className="diag-hero-price">
                    <strong>₹{fmtInr(activeHeroPrice)}</strong>
                    <span>Home Sample Pickup</span>
                  </div>
                  <button
                    type="button"
                    className="diag-hero-cta"
                    style={activeHeroAdded ? {background: '#16a34a', color: '#fff'} : {background: activeHero.ctaBg, color: activeHero.ctaColor}}
                    onClick={e => { e.stopPropagation(); toggleBasket(activeHero.id); }}
                  >
                    {activeHeroAdded ? <><Check size={15} /> Added</> : <><Plus size={15} /> Book Test</>}
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="diag-hero-arrow is-prev"
                aria-label="Previous lab banner"
                aria-controls={heroId}
                onClick={e => { e.stopPropagation(); setHeroIdx(v => (v + HERO_LAB_BANNERS.length - 1) % HERO_LAB_BANNERS.length); }}
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                className="diag-hero-arrow is-next"
                aria-label="Next lab banner"
                aria-controls={heroId}
                onClick={e => { e.stopPropagation(); setHeroIdx(v => (v + 1) % HERO_LAB_BANNERS.length); }}
              >
                <ChevronRight size={20} />
              </button>
            </div>

            <div className="diag-hero-dots" role="group" aria-label="Choose lab test banner">
              {HERO_LAB_BANNERS.map((b, i) => (
                <button
                  key={b.id}
                  type="button"
                  aria-label={`Show banner ${i + 1}: ${b.titleLead} ${b.titleItalic}`}
                  aria-controls={heroId}
                  aria-pressed={i === heroIdx}
                  onClick={() => setHeroIdx(i)}
                  style={{
                    width: i === heroIdx ? 26 : 8,
                    background: i === heroIdx ? '#1e40af' : '#cbd5e1',
                  }}
                />
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Compact Utility Bar */}
      <div className={`diag-wrap ${isCategoryPage ? 'diag-cat-top-wrap' : ''}`}>
        <div className="diag-utility-bar">
          <button
            type="button"
            className="diag-crumb-back"
            onClick={isCategoryPage ? backToLabHome : onBack}
          >
            <ArrowLeft size={14} /> {isCategoryPage ? 'Lab Tests' : 'Store'}
          </button>

          <div className="diag-search-box diag-utility-search">
            <Search size={17} className="diag-search-ico" />
            <input
              type="search"
              value={query}
              onChange={e => { setQuery(e.target.value); setLimit(36); }}
              placeholder="Search all 1,012 tests — CBC, Thyroid, Vitamin D, HbA1c, EDTA…"
              aria-label="Search all lab tests"
            />
            {query && (
              <button type="button" className="diag-search-x" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={15} />
              </button>
            )}
          </div>

          <div className="diag-utility-quick">
            {QUICK_TERMS.slice(0, 4).map(term => (
              <button
                key={term}
                type="button"
                className={query.toLowerCase() === term.toLowerCase() ? 'is-active' : ''}
                onClick={() => { setQuery(term); setSelectedCat('all'); setShowAllPage(true); setLimit(60); }}
              >
                {term}
              </button>
            ))}
          </div>

          <button type="button" className="diag-basket-trigger" onClick={() => setDrawerOpen(true)}>
            <ShoppingBag size={15} />
            <span>Lab Basket</span>
            <b>{basket.length}</b>
          </button>
        </div>
      </div>

      {!isCategoryPage ? (
        /* Overview Landing Page (Clean, No Inline Department Sidebar/List) */
        <div className="diag-wrap diag-below-hero">
          {/* 1. 3-Card Quick Action Strip: All Tests / Health Packages / Upload Prescription */}
          <section className="pe-quick-actions" aria-label="Quick lab booking options">
            <button type="button" className="pe-qa-card is-blue" onClick={() => openCategoryPage('all')}>
              <span className="pe-qa-icon"><TestTubes size={22} /></span>
              <span className="pe-qa-copy">
                <strong>All Lab Tests</strong>
                <span>Browse all {LAB_CATALOG.length.toLocaleString()} verified tests</span>
              </span>
              <ChevronRight size={18} className="pe-qa-arrow" />
            </button>

            <button type="button" className="pe-qa-card is-teal" onClick={() => openCategoryPage(0)}>
              <span className="pe-qa-icon"><PackageCheck size={22} /></span>
              <span className="pe-qa-copy">
                <strong>Health Packages</strong>
                <span>{counts[0] || 22} curated full-body panels</span>
              </span>
              <ChevronRight size={18} className="pe-qa-arrow" />
            </button>

            <a
              href={`https://wa.me/${SUPPORT_WA_NUMBER}?text=${encodeURIComponent('Hello Osudh24, I want to upload my prescription for lab tests.')}`}
              target="_blank"
              rel="noreferrer"
              className="pe-qa-card is-orange"
            >
              <span className="pe-qa-icon"><Upload size={22} /></span>
              <span className="pe-qa-copy">
                <strong>Upload Prescription</strong>
                <span>Share Rx on WhatsApp for quick booking</span>
              </span>
              <ChevronRight size={18} className="pe-qa-arrow" />
            </a>
          </section>

          {/* 2. Slim Trust Highlights Bar */}
          <section className="pe-trust-bar" aria-label="Lab service assurances">
            <div><ShieldCheck size={16} /> <span>Verified Diagnostic Partners</span></div>
            <div><Droplets size={16} /> <span>Safe Home Sample Collection</span></div>
            <div><Clock size={16} /> <span>Same-Day Digital Reports</span></div>
            <div><Phone size={16} /> <span>Lab Desk · {SUPPORT_PHONE_DISPLAY}</span></div>
          </section>

          {/* 3. Previously Browsed / Popular Tests Horizontal Rail */}
          <section className="pe-section" aria-label="Popular diagnostic tests">
            <div className="pe-section-head">
              <div>
                <h2>Frequently Booked <em>Tests</em></h2>
                <p>Everyday diagnostic tests trusted across families — ready for home pickup.</p>
              </div>
              <button type="button" className="pe-view-all" onClick={() => openCategoryPage('all')}>
                View All {LAB_CATALOG.length.toLocaleString()} Tests <ChevronRight size={15} />
              </button>
            </div>
            <div className="pe-rail">
              {popularRail.map(r => {
                const [id, name, catIdx, price, vial, days] = r;
                const cat = LAB_CATEGORIES[catIdx] || LAB_CATEGORIES[0];
                const added = basket.includes(id);
                return (
                  <article key={id} className="pe-rail-card" onClick={() => setDetailId(id)}>
                    <div className="pe-rc-top">
                      <span className="pe-rc-icon" style={{background: `${coolCatColor(cat[4])}16`, color: coolCatColor(cat[4])}}>
                        <FlaskConical size={18} />
                      </span>
                      <span className={`diag-tat-badge ${days === 0 ? 'is-same' : ''}`}>{fmtDays(days)}</span>
                    </div>
                    <h3>{name}</h3>
                    <p className="pe-rc-meta">{cat[1]}{vial ? ` · ${vial}` : ''} · Home pickup</p>
                    <div className="pe-rc-foot">
                      <strong>₹{fmtInr(price)}</strong>
                      <button
                        type="button"
                        className={`diag-add-pill ${added ? 'is-added' : ''}`}
                        onClick={e => { e.stopPropagation(); toggleBasket(id); }}
                      >
                        {added ? <><Check size={13} /> Added</> : <><Plus size={13} /> Add</>}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* 4. Genuine 22 Lab Test Categories (Click any card to open its dedicated page) */}
          <section className="pe-section" aria-label="Diagnostic tests by category">
            <div className="pe-section-head">
              <div>
                <h2>Diagnostic Tests by <em>Category</em></h2>
                <p>Select any medical department to open a dedicated page with all its tests.</p>
              </div>
            </div>
            <div className="pe-cats-grid">
              {LAB_CATEGORIES.map((cat, idx) => (
                <button
                  key={cat[0]}
                  type="button"
                  className="pe-cat-card"
                  onClick={() => openCategoryPage(idx)}
                >
                  <div className="pe-cat-top">
                    <span className="pe-cat-icon" style={{background: `${coolCatColor(cat[4])}18`, color: coolCatColor(cat[4])}}>
                      <FlaskConical size={18} />
                    </span>
                    <span className="pe-cat-count">{counts[idx]} tests</span>
                  </div>
                  <h3>{cat[0]}</h3>
                  <p>{cat[2]}</p>
                </button>
              ))}
            </div>
          </section>

          {/* 5. How Home Testing Works (3-Step Flow) */}
          <section className="diag-steps-strip" aria-label="How home lab testing works">
            <div className="diag-step-item">
              <span className="diag-step-icon"><CalendarCheck size={18} /></span>
              <div>
                <strong>1. Pick tests or share Rx</strong>
                <span>Select tests online or share your prescription on WhatsApp.</span>
              </div>
            </div>
            <div className="diag-step-item">
              <span className="diag-step-icon"><Droplets size={18} /></span>
              <div>
                <strong>2. Gentle home sample pickup</strong>
                <span>Trained technician collects hygienically from your doorstep.</span>
              </div>
            </div>
            <div className="diag-step-item">
              <span className="diag-step-icon"><FileCheck2 size={18} /></span>
              <div>
                <strong>3. Verified digital reports</strong>
                <span>Clear PDF reports delivered on time directly to your phone.</span>
              </div>
            </div>
          </section>

          {/* Bottom Prescription Help Banner */}
          <section className="diag-rx-help">
            <div>
              <h3>Have a doctor&apos;s prescription?</h3>
              <p>Skip searching — send us a photo and our lab coordinator will confirm the exact tests, fasting prep, and pickup time.</p>
            </div>
            <div className="diag-rx-help-btns">
              <a
                href={`https://wa.me/${SUPPORT_WA_NUMBER}?text=${encodeURIComponent('Hello Osudh24, I want to send my prescription for lab tests.')}`}
                target="_blank"
                rel="noreferrer"
                className="diag-wa-btn"
              >
                <MessageCircle size={15} /> Send Rx on WhatsApp
              </a>
              <a href={`tel:${SUPPORT_PHONE_RAW}`} className="diag-call-btn">
                <Phone size={15} /> Call {SUPPORT_PHONE_DISPLAY}
              </a>
            </div>
          </section>
        </div>
      ) : (
        /* Dedicated Full-Width Category / All-Tests Page */
        <div className="diag-wrap diag-cat-page">
          <section className="diag-cat-hero" aria-label="Category summary">
            <div className="diag-cat-hero-left">
              <span
                className="diag-cat-hero-icon"
                style={{
                  background: activeCat ? `${coolCatColor(activeCat[4])}1a` : '#e4ecfc',
                  color: activeCat ? coolCatColor(activeCat[4]) : '#1e40af',
                }}
              >
                {activeCat ? <FlaskConical size={24} /> : <TestTubes size={24} />}
              </span>
              <div>
                <h1>
                  {q ? `Results for “${query.trim()}”` : activeCat ? activeCat[0] : 'All Lab Tests'}
                </h1>
                <p>
                  {q
                    ? `${filtered.length} matching diagnostic ${filtered.length === 1 ? 'test' : 'tests'} with home sample pickup.`
                    : activeCat
                      ? `${activeCat[2]} · Home sample pickup available.`
                      : `Browse all ${LAB_CATALOG.length.toLocaleString()} verified tests across ${LAB_CATEGORIES.length} medical departments.`}
                </p>
              </div>
            </div>
            <button type="button" className="diag-reset-chip" onClick={backToLabHome}>
              <ArrowLeft size={14} /> All Categories
            </button>
          </section>

          <section className="diag-directory">
            <div className="diag-toolbar">
              <div className="diag-toolbar-left">
                <h2>{q ? `Matching tests` : activeCat ? `All ${activeCat[0]}` : 'All Diagnostic Tests'}</h2>
                <span className="diag-result-badge">{filtered.length} {filtered.length === 1 ? 'test' : 'tests'}</span>
              </div>

              <div className="diag-toolbar-right">
                <button
                  type="button"
                  className={`diag-toggle-chip ${sameDayOnly ? 'is-active' : ''}`}
                  onClick={() => { setSameDayOnly(v => !v); setLimit(selectedCat === 'all' ? 36 : 200); }}
                >
                  <Clock size={14} /> Same-Day Reports
                </button>
                <label className="diag-sort-select">
                  <span>Sort</span>
                  <select value={sort} onChange={e => setSort(e.target.value as SortMode)}>
                    <option value="featured">Fastest Report</option>
                    <option value="az">Name A–Z</option>
                    <option value="price_asc">Lowest Price</option>
                    <option value="price_desc">Highest Price</option>
                  </select>
                </label>
                {(sameDayOnly || letter || sort !== 'featured') && (
                  <button type="button" className="diag-clear-all" onClick={resetFilters}>
                    Reset
                  </button>
                )}
              </div>
            </div>

            {!q && (
              <div className="diag-az-strip" role="group" aria-label="Filter tests alphabetically">
                <button type="button" className={!letter ? 'is-active' : ''} onClick={() => { setLetter(''); setLimit(selectedCat === 'all' ? 36 : 200); }}>
                  All
                </button>
                {LETTERS.map(l => (
                  <button
                    key={l}
                    type="button"
                    className={letter === l ? 'is-active' : ''}
                    onClick={() => { setLetter(letter === l ? '' : l); setLimit(selectedCat === 'all' ? 36 : 200); }}
                  >
                    {l}
                  </button>
                ))}
              </div>
            )}

            {filtered.length === 0 ? (
              <div className="diag-empty">
                <h3>No matching lab tests found</h3>
                <p>Try a simpler term like &ldquo;Sugar&rdquo;, &ldquo;CBC&rdquo;, &ldquo;Thyroid&rdquo;, or return to browse all categories.</p>
                <button type="button" className="diag-reset-btn" onClick={backToLabHome}>
                  Back to Lab Categories
                </button>
              </div>
            ) : (
              <>
                <div className="diag-friendly-grid is-full">
                  {shown.map(r => {
                    const [id, name, catIdx, price, vial, days] = r;
                    const cat = LAB_CATEGORIES[catIdx] || LAB_CATEGORIES[0];
                    const tat = fmtDays(days);
                    const fasting = needsFasting(name);
                    const added = basket.includes(id);
                    return (
                      <article key={id} className="diag-friendly-card" onClick={() => setDetailId(id)}>
                        <div className="diag-fc-top">
                          <span className="diag-cat-tag" style={{background: `${coolCatColor(cat[4])}14`, color: coolCatColor(cat[4])}}>
                            {cat[1]}
                          </span>
                          <span className={`diag-tat-badge ${days === 0 ? 'is-same' : ''}`}>
                            {tat}
                          </span>
                        </div>

                        <h3 className="diag-fc-title">{name}</h3>

                        <div className="diag-fc-hints">
                          <span className="diag-hint-chip">{fasting ? 'Fasting advised' : 'No fasting needed'}</span>
                          <span className="diag-hint-chip">Home pickup</span>
                          {vial && <span className="diag-hint-chip is-muted">{vial}</span>}
                        </div>

                        <div className="diag-fc-footer">
                          <div className="diag-fc-price">
                            <strong>₹{fmtInr(price)}</strong>
                            <button
                              type="button"
                              className="diag-details-link"
                              onClick={e => { e.stopPropagation(); setDetailId(id); }}
                            >
                              Test info ›
                            </button>
                          </div>

                          <button
                            type="button"
                            className={`diag-add-pill is-lg ${added ? 'is-added' : ''}`}
                            onClick={e => { e.stopPropagation(); toggleBasket(id); }}
                          >
                            {added ? <><Check size={14} /> Added</> : <><Plus size={14} /> Add</>}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>

                <div className="diag-table-footer">
                  <span>Showing <strong>{shown.length}</strong> of <strong>{filtered.length}</strong> diagnostic tests</span>
                  {remaining > 0 && (
                    <button type="button" className="diag-more-btn" onClick={() => setLimit(v => v + 48)}>
                      Load {Math.min(48, remaining)} more tests
                    </button>
                  )}
                </div>
              </>
            )}
          </section>

          {/* Bottom Prescription Help Banner */}
          <section className="diag-rx-help">
            <div>
              <h3>Have a doctor&apos;s prescription?</h3>
              <p>Skip searching — send us a photo and our lab coordinator will confirm the exact tests, fasting prep, and pickup time.</p>
            </div>
            <div className="diag-rx-help-btns">
              <a
                href={`https://wa.me/${SUPPORT_WA_NUMBER}?text=${encodeURIComponent('Hello Osudh24, I want to send my prescription for lab tests.')}`}
                target="_blank"
                rel="noreferrer"
                className="diag-wa-btn"
              >
                <MessageCircle size={15} /> Send Rx on WhatsApp
              </a>
              <a href={`tel:${SUPPORT_PHONE_RAW}`} className="diag-call-btn">
                <Phone size={15} /> Call {SUPPORT_PHONE_DISPLAY}
              </a>
            </div>
          </section>
        </div>
      )}

      {/* Test Details Modal */}
      {detailRec && (() => {
        const [rid, name, catIdx, price, vial, days] = detailRec;
        const cat = LAB_CATEGORIES[catIdx] || LAB_CATEGORIES[0];
        const tat = fmtDays(days);
        const added = basket.includes(rid);
        const nl = name.toLowerCase();
        const prep = nl.includes('fasting') || nl.includes('lipid') || nl.includes('triglyceride') || nl.includes('insulin') || nl.includes('diabetic')
          ? '8–12 hours overnight fasting is usually advised (plain water allowed).'
          : 'No special fasting is usually required unless advised by your physician.';
        const waMsg = encodeURIComponent(
          `Hello Osudh24 Diagnostics, I would like to book:\n• ${name}\n• Code: ${rid}\n• Rate: ₹${fmtInr(price)}\n• Sample: ${vial || 'Standard'}\n• Report: ${tat}`,
        );
        return (
          <div className="diag-backdrop" onClick={() => setDetailId(null)}>
            <div className="diag-modal" role="dialog" aria-modal="true" aria-label={name} onClick={e => e.stopPropagation()}>
              <div className="diag-modal-head">
                <div>
                  <span className="diag-cat-tag" style={{background: `${coolCatColor(cat[4])}16`, color: coolCatColor(cat[4])}}>{cat[0]}</span>
                  <h3>{name}</h3>
                  <small>Reference Code: {rid}</small>
                </div>
                <button type="button" className="diag-icon-close" onClick={() => setDetailId(null)} aria-label="Close details">
                  <X size={19} />
                </button>
              </div>
              <div className="diag-modal-stats">
                <div><span>TEST RATE</span><strong>₹{fmtInr(price)}</strong></div>
                <div><span>SAMPLE / VIAL</span><strong>{vial || 'Lab confirm'}</strong></div>
                <div><span>TURNAROUND</span><strong>{tat}</strong></div>
              </div>
              <div className="diag-modal-notes">
                <p><b>Department:</b> {cat[0]} — {cat[2]}.</p>
                <p><b>Preparation:</b> {prep}</p>
                <p><b>Collection:</b> Home sample pickup &amp; lab walk-in both available.</p>
              </div>
              <div className="diag-modal-actions">
                <button
                  type="button"
                  className={`diag-primary-wide ${added ? 'is-added' : ''}`}
                  onClick={() => toggleBasket(rid)}
                >
                  {added ? '✓ Added to Lab Basket' : `Add to Lab Basket · ₹${fmtInr(price)}`}
                </button>
                <div className="diag-dual-row">
                  <a href={`https://wa.me/${SUPPORT_WA_NUMBER}?text=${waMsg}`} target="_blank" rel="noreferrer" className="diag-wa-btn">
                    <MessageCircle size={15} /> Book on WhatsApp
                  </a>
                  <a href={`tel:${SUPPORT_PHONE_RAW}`} className="diag-call-btn">
                    <Phone size={15} /> Call Lab Desk
                  </a>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Right-Side Slide-Over Lab Basket Drawer */}
      {drawerOpen && (
        <div className="diag-backdrop is-drawer" onClick={() => setDrawerOpen(false)}>
          <aside className="diag-drawer" role="dialog" aria-modal="true" aria-label="Lab Basket" onClick={e => e.stopPropagation()}>
            <div className="diag-drawer-head">
              <div>
                <h3>Lab Basket</h3>
                <p>{basketItems.length} {basketItems.length === 1 ? 'test' : 'tests'} selected</p>
              </div>
              <button type="button" className="diag-icon-close" onClick={() => setDrawerOpen(false)} aria-label="Close Lab Basket">
                <X size={19} />
              </button>
            </div>

            {basketItems.length === 0 ? (
              <div className="diag-drawer-empty">
                <ShoppingBag size={36} strokeWidth={1.4} />
                <p>Your lab basket is empty.</p>
                <span>Add tests from the directory to get an instant total estimate and book via WhatsApp or call.</span>
              </div>
            ) : (
              <>
                <div className="diag-drawer-list">
                  {basketItems.map(r => (
                    <div key={r[0]} className="diag-drawer-item">
                      <div>
                        <strong>{r[1]}</strong>
                        <span>{fmtDays(r[5])}{r[4] ? ` · ${r[4]}` : ''} · {r[0]}</span>
                      </div>
                      <div className="diag-drawer-item-end">
                        <b>₹{fmtInr(r[3])}</b>
                        <button type="button" onClick={() => toggleBasket(r[0])} aria-label={`Remove ${r[1]}`}>
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="diag-drawer-foot">
                  <div className="diag-drawer-total">
                    <span>Estimated Total</span>
                    <strong>₹{fmtInr(basketTotal)}</strong>
                  </div>
                  <button type="button" className="diag-wa-btn is-full" onClick={bookBasketWhatsApp}>
                    <MessageCircle size={16} /> Book All on WhatsApp
                  </button>
                  <a href={`tel:${SUPPORT_PHONE_RAW}`} className="diag-call-btn is-full">
                    <Phone size={15} /> Call Lab Desk · {SUPPORT_PHONE_DISPLAY}
                  </a>
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
