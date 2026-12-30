import {useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {ChevronDown, HelpCircle, MapPin, ShoppingCart, UserRound} from 'lucide-react';
import type {CatalogSearchResult} from '@/lib/catalog-search-types';
import type {Product} from '@/lib/types';
import {MedicineSearch} from './medicine-search';
import './medicine-header.css';

export interface MedicineHeaderProps {
  categories: readonly {name: string; short: string}[];
  query: string;
  result: CatalogSearchResult | null;
  loading: boolean;
  error: string;
  locationLabel: string;
  cartCount: number;
  accountLabel: string;
  onQuery: (value: string) => void;
  onSearchSubmit: () => void;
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
  onCart: () => void;
}

export function MedicineHeader(props: MedicineHeaderProps) {
  const id = useId();
  const categories = useRef<HTMLElement>(null);
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);
  const menu = useRef<HTMLDivElement>(null);
  const reason = useRef<'hover' | 'click' | 'keyboard' | null>(null);
  const pendingFocus = useRef<'first' | 'last' | null>(null);
  const [openMenu, setOpenMenu] = useState<number | null>(null);
  const [menuLeft, setMenuLeft] = useState(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const activeCategory = openMenu === null ? null : props.categories[openMenu];

  function closeMenu(restoreFocus = false) {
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
    if (row && trigger) setMenuLeft(Math.max(0, Math.min(trigger.left - row.left, row.width - Math.min(260, row.width))));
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

  function location(className: string) {
    return <button type="button" className={`medicine-header-location ${className}`} aria-label={`Delivery location: ${props.locationLabel}`} onClick={() => act(props.onLocation)}>
      <MapPin size={17} aria-hidden="true" /><span>{props.locationLabel}</span><ChevronDown size={14} aria-hidden="true" />
    </button>;
  }

  return <header className="medicine-header">
    <div className="medicine-header-top">
      <a className="medicine-header-logo" href="#top" aria-label="Osudh24 home" onClick={event => { event.preventDefault(); act(props.onHome); }}>
        <img src="/osudh24-logo.png" alt="Osudh24" width="120" height="44" />
      </a>
      {location('medicine-header-location-mobile')}
      <nav className="medicine-header-services" aria-label="Store services">
        <button type="button" className="is-active" aria-current="page" onClick={() => act(() => props.onBrowse('Medicines'))}>MEDICINES</button>
        <button type="button" onClick={() => act(() => props.onBrowse('Health & wellness'))}>HEALTH<br />PRODUCTS</button>
        <button type="button" onClick={() => act(() => props.onBrowse('Vitamins & supplements'))}>VITAMINS</button>
        <button type="button" onClick={() => act(() => props.onBrowse('Diabetes care'))}>DIABETES<br />CARE</button>
        <button type="button" onClick={() => act(() => props.onBrowse('Health devices'))}>HEALTH<br />DEVICES</button>
        <button type="button" onClick={() => act(props.onDoctors)}>DOCTORS</button>
        <button type="button" onClick={() => act(props.onPrescription)}>PRESCRIPTIONS</button>
        <button type="button" onClick={() => act(props.onOrders)}>MY<br />ORDERS</button>
      </nav>
      <div className="medicine-header-actions">
        <button type="button" className="medicine-header-account" aria-label={`Account: ${props.accountLabel}`} onClick={() => act(props.onAccount)}>
          <UserRound size={19} className="medicine-header-mobile-icon" aria-hidden="true" /><span>{props.accountLabel}</span>
        </button>
        <button type="button" className="medicine-header-offers" onClick={() => act(props.onOffers)}>Offers</button>
        <button type="button" className="medicine-header-cart" aria-label={`Open cart, ${props.cartCount} ${props.cartCount === 1 ? 'item' : 'items'}`} onClick={() => act(props.onCart)}>
          <ShoppingCart size={23} aria-hidden="true" /><span>{props.cartCount}</span>
        </button>
        <button type="button" className="medicine-header-help" aria-label="Need help?" onClick={() => act(props.onHelp)}>
          <HelpCircle size={19} className="medicine-header-mobile-icon" aria-hidden="true" /><span>Need help?</span>
        </button>
      </div>
    </div>
    <div className="medicine-header-search-row">
      {location('medicine-header-location-desktop')}
      <MedicineSearch inputId={`${id}-desktop-search`} ariaLabel="Search medicines, brands and compositions" className="medicine-header-search-desktop"
        query={props.query} result={props.result} loading={props.loading} error={props.error}
        onChange={props.onQuery} onSubmit={props.onSearchSubmit} onOpen={props.onOpenProduct} />
      <MedicineSearch inputId={`${id}-mobile-search`} ariaLabel="Search medicines, brands and compositions" className="medicine-header-search-mobile"
        query={props.query} result={props.result} loading={props.loading} error={props.error}
        onChange={props.onQuery} onSubmit={props.onSearchSubmit} onOpen={props.onOpenProduct} />
      <div className="medicine-header-quick-order">
        <button type="button" className="medicine-header-welcome" onClick={() => act(props.onOffers)}>WELCOME10: 10% off</button>
        <button type="button" className="medicine-header-order-button" onClick={() => act(props.onPrescription)}>Quick order</button>
      </div>
    </div>
    <nav ref={categories} className="medicine-header-categories" aria-label="Medicine categories">
      <div className="medicine-header-category-strip" onScroll={() => {if (openMenu !== null) positionMenu(openMenu);}}>
        {props.categories.map((category, index) => <button key={category.name} type="button"
          ref={element => {triggers.current[index] = element;}}
          className="medicine-header-category" aria-haspopup="menu" aria-expanded={openMenu === index}
          aria-controls={openMenu === index ? `${id}-category-menu` : undefined}
          onClick={event => {
            if (event.detail === 0) showMenu(index, 'keyboard', 'first');
            else if (openMenu === index && reason.current !== 'hover') closeMenu();
            else showMenu(index, 'click');
          }}
          onPointerEnter={event => {if (event.pointerType === 'mouse' && window.matchMedia('(hover: hover)').matches) showMenu(index, 'hover');}}
          onPointerLeave={event => {
            if (event.pointerType === 'mouse' && reason.current === 'hover' && !menu.current?.contains(event.relatedTarget as Node)
              && !event.currentTarget.contains(document.activeElement)) closeMenu();
          }}
          onBlur={event => {if (!menu.current?.contains(event.relatedTarget as Node) && !event.currentTarget.contains(event.relatedTarget as Node)) closeMenu();}}
          onKeyDown={event => triggerKey(event, index)}>
          {category.short}<ChevronDown size={12} aria-hidden="true" />
        </button>)}
        <button type="button" className="medicine-header-category medicine-header-brands" onClick={() => act(props.onBrowseBrands)}>Brands</button>
      </div>
      {activeCategory && <div ref={menu} id={`${id}-category-menu`} className="medicine-header-category-menu" role="menu"
        aria-label={activeCategory.short} style={{left: menuLeft}} onKeyDown={menuKey}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node) && !triggers.current[openMenu!]?.contains(event.relatedTarget as Node)) closeMenu();
        }}
        onPointerLeave={event => {
          if (event.pointerType === 'mouse' && reason.current === 'hover' && !triggers.current[openMenu!]?.contains(event.relatedTarget as Node)
            && !event.currentTarget.contains(document.activeElement)) closeMenu();
        }}>
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => act(() => props.onBrowse(activeCategory.name))}>View all {activeCategory.short}</button>
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => act(props.onBrowseBrands)}>Browse all brands</button>
      </div>}
    </nav>
  </header>;
}
