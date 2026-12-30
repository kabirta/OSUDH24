import type {Product} from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const SAMPLE_PHOTOS = [
  {id: 1, name: 'Daily multivitamin', type: 'Vitamins & supplements', size: '60 tablets', src: '/images/products/multivitamin.jpg'},
  {id: 2, name: 'Digital blood pressure monitor', type: 'Health devices', size: '1 device', src: '/images/products/bp-monitor.jpg'},
  {id: 4, name: 'Pure aloe vera gel', type: 'Ayurveda & wellness', size: '150 ml', src: '/images/products/aloe-gel.jpg'},
];

const emptyText = (value: unknown) => value === undefined || (typeof value === 'string' && !value.trim());

/** Stock photos belong to the exact original samples, never to a reused product ID. */
export function productPhoto(product: Product): {src: string; alt: string} | null {
  const name = typeof product.name === 'string' && product.name.trim() ? product.name : 'Product image';
  if (typeof product.imageId === 'string' && UUID.test(product.imageId)
    && product.imageUrl === `/api/product-images/${product.imageId}`) {
    const alt = typeof product.imageAlt === 'string' && product.imageAlt.trim() && product.imageAlt.length <= 240 && !CONTROLS.test(product.imageAlt)
      ? product.imageAlt : name;
    return {src: product.imageUrl, alt};
  }
  if (typeof product.sourceImageId === 'string' && HASH.test(product.sourceImageId)
    && product.sourceImageUrl === `/api/catalog-images/${product.sourceImageId}`) {
    const alt = typeof product.sourceImageAlt === 'string' && product.sourceImageAlt.trim() && product.sourceImageAlt.length <= 240 && !CONTROLS.test(product.sourceImageAlt)
      ? product.sourceImageAlt : name;
    return {src: product.sourceImageUrl, alt};
  }
  if (!emptyText(product.brand) || !emptyText(product.manufacturer)
    || (product.composition !== undefined && (!Array.isArray(product.composition) || product.composition.length !== 0))) return null;
  const sample = SAMPLE_PHOTOS.find(photo => photo.id === product.id && photo.name === product.name
    && photo.type === product.type && photo.size === product.size);
  return sample ? {src: sample.src, alt: name} : null;
}
