import { useState } from 'react';
import type { Product } from '@/lib/types';

const PRODUCT_PHOTOS: Record<number, string> = {
  1: '/images/products/multivitamin.jpg',
  2: '/images/products/bp-monitor.jpg',
  4: '/images/products/aloe-gel.jpg',
};

const TINT_MAP: Record<string, { bg: string; accent: string; soft: string }> = {
  orange: { bg: '#FFF8F0', accent: '#C2691C', soft: '#FFEDD5' },
  blue: { bg: '#F2F7FF', accent: '#1E4FA8', soft: '#DBEAFE' },
  green: { bg: '#F1FBF6', accent: '#0F8C4A', soft: '#D1FAE5' },
  lime: { bg: '#F4FBF1', accent: '#15803D', soft: '#DCFCE7' },
};

function VectorPackshot({ product }: { product: Product }) {
  const palette = TINT_MAP[product.color] || TINT_MAP.blue;
  const shortTitle = product.label.replace(/\n/g, ' ').slice(0, 18);

  if (product.color === 'blue' || product.type === 'Health devices') {
    return (
      <svg width="136" height="116" viewBox="0 0 136 116" fill="none" aria-hidden="true" className="drop-shadow-sm">
        <rect x="14" y="18" width="108" height="80" rx="14" fill="#FFFFFF" stroke={palette.accent} strokeWidth="2.2" />
        <rect x="14" y="18" width="16" height="80" rx="5" fill={palette.accent} />
        <rect x="40" y="30" width="68" height="30" rx="7" fill={palette.soft} stroke={palette.accent} strokeOpacity="0.28" />
        <text x="74" y="50" textAnchor="middle" fontSize="14" fontWeight="800" fill={palette.accent}>120/80</text>
        <text x="74" y="75" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#334155">{shortTitle}</text>
        <rect x="52" y="83" width="44" height="4" rx="2" fill="#CBD5E1" />
      </svg>
    );
  }

  if (product.color === 'lime') {
    return (
      <svg width="136" height="116" viewBox="0 0 136 116" fill="none" aria-hidden="true" className="drop-shadow-sm">
        <rect x="34" y="18" width="68" height="15" rx="6" fill={palette.accent} />
        <rect x="28" y="31" width="80" height="66" rx="16" fill="#FFFFFF" stroke={palette.accent} strokeWidth="2.2" />
        <rect x="36" y="43" width="64" height="42" rx="8" fill={palette.soft} />
        <path d="M68 51C73 56 73 64 68 69C63 64 63 56 68 51Z" fill={palette.accent} />
        <text x="68" y="80" textAnchor="middle" fontSize="9" fontWeight="700" fill="#14532D">{shortTitle}</text>
      </svg>
    );
  }

  if (product.color === 'green') {
    return (
      <svg width="136" height="116" viewBox="0 0 136 116" fill="none" aria-hidden="true" className="drop-shadow-sm">
        <path d="M68 12H83M68 12V26" stroke={palette.accent} strokeWidth="4" strokeLinecap="round" />
        <rect x="54" y="24" width="28" height="10" rx="4" fill={palette.accent} />
        <rect x="42" y="34" width="52" height="68" rx="14" fill="#FFFFFF" stroke={palette.accent} strokeWidth="2.2" />
        <rect x="48" y="48" width="40" height="38" rx="6" fill={palette.soft} />
        <path d="M68 57V69M62 63H74" stroke={palette.accent} strokeWidth="3" strokeLinecap="round" />
        <text x="68" y="80" textAnchor="middle" fontSize="8" fontWeight="700" fill="#065F46">{shortTitle.slice(0, 12)}</text>
      </svg>
    );
  }

  return (
    <svg width="136" height="116" viewBox="0 0 136 116" fill="none" aria-hidden="true" className="drop-shadow-sm">
      <rect x="48" y="12" width="40" height="14" rx="5" fill="#1E293B" />
      <rect x="40" y="26" width="56" height="74" rx="16" fill="#FFFFFF" stroke={palette.accent} strokeWidth="2.2" />
      <rect x="46" y="42" width="44" height="44" rx="7" fill={palette.soft} />
      <path d="M68 51V63M62 57H74" stroke={palette.accent} strokeWidth="3" strokeLinecap="round" />
      <text x="68" y="78" textAnchor="middle" fontSize="8.5" fontWeight="800" fill={palette.accent}>{shortTitle.slice(0, 12)}</text>
    </svg>
  );
}

export function ProductVisual({ product }: { product: Product }) {
  const [imgFailed, setImgFailed] = useState(false);
  const photo = PRODUCT_PHOTOS[product.id];
  const palette = TINT_MAP[product.color] || TINT_MAP.blue;

  if (photo && !imgFailed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#F6F8FB]">
        <img
          src={photo}
          alt={product.name}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain mix-blend-multiply p-2 transition-transform duration-300 group-hover:scale-105"
        />
      </div>
    );
  }

  return (
    <div
      className="w-full h-full flex items-center justify-center transition-transform duration-300 group-hover:scale-105"
      style={{ backgroundColor: palette.bg }}
    >
      <VectorPackshot product={product} />
    </div>
  );
}
