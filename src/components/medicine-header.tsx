import {useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {ChevronDown, ChevronRight, MapPin, ShoppingCart, UserRound} from 'lucide-react';
import type {CatalogSearchResult} from '@/lib/catalog-search-types';
import type {Product} from '@/lib/types';
import {MedicineSearch} from './medicine-search';
import './medicine-header.css';

export type HeaderActiveTab = 'medicines' | 'doctors' | 'labs' | 'about';

const SUBCATEGORIES: Record<string, readonly {label: string; category: string}[]> = {
  'Medicines': [
    {label: 'Fever & Pain Relief', category: 'Medicines'},
    {label: 'Cold & Cough', category: 'Medicines'},
    {label: 'Stomach & Digestion', category: 'Medicines'},
    {label: 'Heart & Blood Pressure', category: 'Health devices'},
    {label: 'First Aid & Essentials', category: 'Health & wellness'},
  ],
  'Health & wellness': [
    {label: 'Immunity Support', category: 'Vitamins & supplements'},
    {label: 'Daily Multivitamins', category: 'Vitamins & supplements'},
    {label: 'Bone & Joint Care', category: 'Vitamins & supplements'},
    {label: 'Digestive Wellness', category: 'Health & wellness'},
    {label: 'Aloe Vera & Herbal Care', category: 'Health & wellness'},
  ],
  'Vitamins & supplements': [
    {label: 'Daily Multivitamins', category: 'Vitamins & supplements'},
    {label: 'Vitamin D3 & Calcium', category: 'Vitamins & supplements'},
    {label: 'Vitamin C & Immunity', category: 'Vitamins & supplements'},
    {label: 'Iron & Minerals', category: 'Vitamins & supplements'},
    {label: 'Wellness Supplements', category: 'Health & wellness'},
  ],
  'Diabetes care': [
    {label: 'Blood Pressure & Sugar Monitors', category: 'Health devices'},
    {label: 'Glucometers & Strips', category: 'Health devices'},
    {label: 'Diabetes Medicines', category: 'Diabetes care'},
    {label: 'Nutrition & Supplements', category: 'Vitamins & supplements'},
  ],
  'Skin & personal care': [
    {label: 'Gentle Face Cleansers', category: 'Skin & personal care'},
    {label: 'Aloe Vera & Soothing Gels', category: 'Health & wellness'},
    {label: 'Sun Protection', category: 'Skin & personal care'},
    {label: 'Moisturizers & Daily Care', category: 'Skin & personal care'},
    {label: 'Personal Hygiene', category: 'Skin & personal care'},
  ],
  'Mother & baby': [
    {label: 'Baby Care Essentials', category: 'Mother & baby'},
    {label: 'Gentle Cleansers & Lotions', category: 'Skin & personal care'},
    {label: 'Maternal Vitamins', category: 'Vitamins & supplements'},
    {label: 'Family Wellness', category: 'Health & wellness'},
  ],
  'Health devices': [
    {label: 'Digital BP Monitors', category: 'Health devices'},
    {label: 'Thermometers', category: 'Health devices'},
    {label: 'Pulse Oximeters', category: 'Health devices'},
    {label: 'Glucometers', category: 'Health devices'},
    {label: 'Vaporizers & Nebulizers', category: 'Health devices'},
  ],
};

export interface MedicineHeaderProps {
  categories: readonly {name: string; short: string}[];
  activeTab: HeaderActiveTab;
  showSpotlight?: boolean;
  query: string;
  result: CatalogSearchResult | null;
  loading: boolean;
  error: string;
  locationLabel: string;
  cartCount: number;
  accountLabel: string;
  onQuery: (value: string) => void;
  onSearchSubmit: () => void;
  onSearchKeyword: (keyword: string) => void;
  onOpenProduct: (product: Product) => void;
  onHome: () => void;
  onBrowse: (category: string) => void;
  onBrowseBrands: () => void;
  onOffers: () => void;
  onOrders: () => void;
  onPrescription: () => void;
  onAccount: () => void;
  onLocation: () => void;
  onHelp: () => void;
  onDoctors: () => void;
  onLabTests: () => void;
  onAbout: () => void;
  onCart: () => void;
}

export function MedicineHeader(props: MedicineHeaderProps) {
  const id = useId();
  const categories = useRef<HTMLElement>(null);
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);
  const menu = useRef<HTMLDivElement>(null);
  const reason = useRef<'hover' | 'click' | 'keyboard' | null>(null);
  const pendingFocus = useRef<'first' | 'last' | null>(null);
  const closeTimer = useRef<number | null>(null);
  const [openMenu, setOpenMenu] = useState<number | null>(null);
  const [menuLeft, setMenuLeft] = useState(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const activeCategory = openMenu === null ? null : props.categories[openMenu];
  const activeSubs = activeCategory ? SUBCATEGORIES[activeCategory.name] || [] : [];
  const showSpotlight = props.showSpotlight ?? true;

  function cancelClose() {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }

  function scheduleClose() {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      if (reason.current === 'hover') closeMenu();
    }, 180);
  }

  useEffect(() => cancelClose, []);

  function closeMenu(restoreFocus = false) {
    cancelClose();
    const previous = openMenu;
    reason.current = null;
    pendingFocus.current = null;
    setOpenMenu(null);
    if (restoreFocus && previous !== null) triggers.current[previous]?.focus();
  }

  function act(callback: () => void) {
    closeMenu();
    callback();
  }

  function positionMenu(index: number) {
    const row = categories.current?.getBoundingClientRect();
    const trigger = triggers.current[index]?.getBoundingClientRect();
    if (row && trigger) {
      setMenuLeft(Math.max(0, Math.min(trigger.left - row.left, row.width - Math.min(268, row.width))));
    }
  }

  function showMenu(index: number, from: 'hover' | 'click' | 'keyboard', focus?: 'first' | 'last') {
    reason.current = from;
    positionMenu(index);
    setOpenMenu(index);
    if (focus) {
      pendingFocus.current = focus;
      setFocusRequest(value => value + 1);
    }
  }

  useLayoutEffect(() => {
    if (openMenu === null) return;
    positionMenu(openMenu);
    if (pendingFocus.current) {
      const items = menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
      (pendingFocus.current === 'last' ? items?.[items.length - 1] : items?.[0])?.focus();
      pendingFocus.current = null;
    }
  }, [openMenu, focusRequest]);

  useEffect(() => {
    if (openMenu === null) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!triggers.current[openMenu]?.contains(target) && !menu.current?.contains(target)) closeMenu();
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      const focused = document.activeElement;
      closeMenu(!!focused && (!!menu.current?.contains(focused) || !!triggers.current[openMenu]?.contains(focused)));
    };
    const resize = () => positionMenu(openMenu);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', resize);
    };
  }, [openMenu]);

  function triggerKey(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      showMenu(index, 'keyboard', event.key === 'ArrowUp' ? 'last' : 'first');
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + props.categories.length) % props.categories.length;
      closeMenu();
      triggers.current[next]?.focus();
    }
  }

  function menuKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') || []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      reason.current = 'keyboard';
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  }

  return (
    <header className="mh">
      {/* Row 1: Ultra-Clean Top Bar */}
      <div className="mh-bar">
        <div className="mh-bar-inner">
          <div className="mh-left">
            <a
              className="mh-logo"
              href="#top"
              aria-label="Osudh24 home"
              onClick={event => { event.preventDefault(); act(props.onHome); }}
            >
              <img src="/osudh24-logo.png" alt="Osudh24 Pharmacy & Wellness" width="138" height="46" />
            </a>

            <span className="mh-divider" aria-hidden="true" />

            <button
              type="button"
              className="mh-pin"
              aria-label={`Delivery location: ${props.locationLabel}`}
              onClick={() => act(props.onLocation)}
            >
              <MapPin size={15} aria-hidden="true" />
              <span>{props.locationLabel}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>
          </div>

          <nav className="mh-nav" aria-label="Store services">
            <button
              type="button"
              className={props.activeTab === 'medicines' ? 'is-active' : undefined}
              aria-current={props.activeTab === 'medicines' ? 'page' : undefined}
              onClick={() => act(() => props.onHome())}
            >
              Medicines
            </button>
            <button
              type="button"
              className={props.activeTab === 'doctors' ? 'is-active' : undefined}
              aria-current={props.activeTab === 'doctors' ? 'page' : undefined}
              onClick={() => act(props.onDoctors)}
            >
              Doctors
            </button>
            <button
              type="button"
              className={props.activeTab === 'labs' ? 'is-active' : undefined}
              aria-current={props.activeTab === 'labs' ? 'page' : undefined}
              onClick={() => act(props.onLabTests)}
            >
              Lab Tests
            </button>
            <button
              type="button"
              className={props.activeTab === 'about' ? 'is-active' : undefined}
              aria-current={props.activeTab === 'about' ? 'page' : undefined}
              onClick={() => act(props.onAbout)}
            >
              About Osudh24
            </button>
          </nav>

          <div className="mh-actions">
            <button
              type="button"
              className="mh-account"
              aria-label={`Account: ${props.accountLabel}`}
              onClick={() => act(props.onAccount)}
            >
              <UserRound size={17} aria-hidden="true" />
              <span>{props.accountLabel}</span>
            </button>

            <button
              type="button"
              className="mh-cart"
              aria-label={`Open cart, ${props.cartCount} ${props.cartCount === 1 ? 'item' : 'items'}`}
              onClick={() => act(props.onCart)}
            >
              <ShoppingCart size={18} aria-hidden="true" />
              <strong className="mh-cart-label">Cart</strong>
              <span className="mh-cart-count">{props.cartCount}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Centered Standalone Search + Health Texture + Category Pills & Subcategories */}
      {showSpotlight && (
        <div className="mh-spotlight">
          <div className="mh-spotlight-inner">
            <div className="mh-search-wrap">
              <MedicineSearch
                inputId={`${id}-search`}
                ariaLabel="Search medicines, brands and compositions"
                className="mh-search"
                query={props.query}
                result={props.result}
                loading={props.loading}
                error={props.error}
                onChange={props.onQuery}
                onSubmit={props.onSearchSubmit}
                onOpen={props.onOpenProduct}
              />
            </div>

            <nav ref={categories} className="mh-cats" aria-label="Medicine categories">
              <div className="mh-cats-strip" onScroll={() => { if (openMenu !== null) positionMenu(openMenu); }}>
                {props.categories.map((category, index) => (
                  <button
                    key={category.name}
                    type="button"
                    ref={element => { triggers.current[index] = element; }}
                    className="mh-cat-btn"
                    aria-haspopup="menu"
                    aria-expanded={openMenu === index}
                    aria-controls={openMenu === index ? `${id}-category-menu` : undefined}
                    onClick={event => {
                      if (event.detail === 0) showMenu(index, 'keyboard', 'first');
                      else if (openMenu === index && reason.current !== 'hover') closeMenu();
                      else showMenu(index, 'click');
                    }}
                    onPointerEnter={event => {
                      if (event.pointerType === 'mouse' && window.matchMedia('(hover: hover)').matches) {
                        cancelClose();
                        showMenu(index, 'hover');
                      }
                    }}
                    onPointerLeave={event => {
                      if (event.pointerType === 'mouse' && reason.current === 'hover') {
                        scheduleClose();
                      }
                    }}
                    onBlur={event => {
                      const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
                      if (!menu.current?.contains(next) && !event.currentTarget.contains(next)) {
                        closeMenu();
                      }
                    }}
                    onKeyDown={event => triggerKey(event, index)}
                  >
                    {category.short}
                    <ChevronDown size={12} aria-hidden="true" />
                  </button>
                ))}
                <button type="button" className="mh-cat-btn" onClick={() => act(props.onBrowseBrands)}>
                  Brands
                </button>
              </div>

              {activeCategory && (
                <div
                  ref={menu}
                  id={`${id}-category-menu`}
                  className="mh-menu"
                  role="menu"
                  aria-label={activeCategory.short}
                  style={{left: menuLeft}}
                  onKeyDown={menuKey}
                  onBlur={event => {
                    const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
                    if (!event.currentTarget.contains(next) && !(openMenu !== null && triggers.current[openMenu]?.contains(next))) {
                      closeMenu();
                    }
                  }}
                  onPointerEnter={() => cancelClose()}
                  onPointerLeave={event => {
                    if (event.pointerType === 'mouse' && reason.current === 'hover') {
                      scheduleClose();
                    }
                  }}
                >
                  <div className="mh-menu-head">{activeCategory.short}</div>
                  {activeSubs.map(sub => (
                    <button
                      key={sub.label}
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      onClick={() => act(() => props.onBrowse(sub.category))}
                    >
                      <span>{sub.label}</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  ))}
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className="is-view-all"
                    onClick={() => act(() => props.onBrowse(activeCategory.name))}
                  >
                    <span>View all {activeCategory.short}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
            </nav>
          </div>
        </div>
      )}
    </header>
  );
}
