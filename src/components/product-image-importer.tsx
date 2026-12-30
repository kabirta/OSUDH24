import {useEffect, useId, useRef, useState} from 'react';
import {CheckCircle2, ChevronDown, FileSpreadsheet, ImagePlus, LoaderCircle, Search, Trash2, UploadCloud} from 'lucide-react';
import type {Product} from '../lib/types';
import {
  buildImageManifestTemplate,
  MAX_IMAGE_IMPORT_FILES,
  MAX_PRODUCT_IMAGE_BYTES,
  parseImageManifest,
  productImageIdentity,
  productImageIdentityText,
  suggestImageProduct,
  type ImageImportProduct,
} from '../lib/product-image-import';
import './product-image-importer.css';

type ImageProduct = ImageImportProduct & {imageId?: string; imageUrl?: string; imageAlt?: string};
type UploadStatus = 'ready' | 'uploading' | 'uploaded' | 'failed';
type ImportRow = {
  id: string;
  file: File;
  preview: string;
  productId: number | null;
  productSnapshot: ImageProduct | null;
  expectedImageId: string;
  altText: string;
  match: string;
  selected: boolean;
  replaceConfirmed: boolean;
  status: UploadStatus;
  error: string;
  uploadId: string;
  search: string;
};

interface ProductImageImporterProps {
  products: ImageImportProduct[];
  account: string;
  onSaved: () => Promise<unknown>;
}

const ACCEPT = 'image/jpeg,image/png,image/webp';
const MIME_TYPES = new Set(ACCEPT.split(','));
const mime = (file: File) => file.type || (/\.jpe?g$/i.test(file.name) ? 'image/jpeg' : /\.png$/i.test(file.name) ? 'image/png' : /\.webp$/i.test(file.name) ? 'image/webp' : '');
const imageId = (product?: ImageProduct) => product?.imageId || 'none';
const snapshotProduct = (product?: ImageProduct): ImageProduct | null => product ? {...product, composition: product.composition ? [...product.composition] : undefined, aliases: product.aliases ? [...product.aliases] : undefined} : null;
const identityChanged = (row: ImportRow, product?: ImageProduct) => !!product && !!row.productSnapshot && productImageIdentityText(product) !== productImageIdentityText(row.productSnapshot);
const filenameKey = (filename: string) => filename.normalize('NFKC').toLocaleLowerCase('en-US');
const altFor = (product?: ImageProduct) => product ? `${product.name}${product.size ? ` · ${product.size}` : ''}`.slice(0, 240) : '';
const productLabel = (product: ImageProduct) => `#${product.id} · ${product.name} · ${product.size}${product.brand ? ` · ${product.brand}` : ''}`;
const reasonLabel = (reason: string) => reason === 'product-id' ? 'Suggested from product ID' : reason === 'exact-name' ? 'Suggested from exact name' : reason === 'ambiguous' ? 'Multiple matches — choose a medicine' : 'Choose a medicine';
const safeError = (value: unknown) => typeof value === 'string' && value.trim() ? value.slice(0, 350) : 'The image could not be saved. Please retry.';

function fileError(file: File) {
  if (!file.name || file.name.length > 255 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069/\\]/.test(file.name) || /^[A-Za-z]:/.test(file.name)) return 'Use a filename of up to 255 characters without folders or control characters.';
  if (!MIME_TYPES.has(mime(file)) || !/\.(?:jpe?g|png|webp)$/i.test(file.name)) return 'Choose a JPG, PNG or WebP image.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > MAX_PRODUCT_IMAGE_BYTES) return 'This image exceeds the 4 MB limit.';
  return '';
}

function baseProblem(row: ImportRow, products: Map<number, ImageProduct>) {
  const invalid = fileError(row.file);
  if (invalid) return invalid;
  const product = row.productId === null ? undefined : products.get(row.productId);
  if (!product) return 'Select an active medicine for this image.';
  if (!row.productSnapshot || identityChanged(row, product)) return 'Medicine details changed after this match. Refresh the link and review the name, composition and pack size again.';
  if (imageId(product) !== row.expectedImageId && product.imageId !== row.uploadId) return 'The current product image changed. Refresh this link before uploading.';
  if (row.altText.length > 240 || /[\u0000-\u001f\u007f]/.test(row.altText)) return 'Enter image description text of up to 240 characters.';
  if (!row.altText.trim()) return 'Enter an image description.';
  if (product.imageId && product.imageId !== row.uploadId && !row.replaceConfirmed) return 'Confirm replacement of the current image.';
  return '';
}

function rowProblems(rows: ImportRow[], products: Map<number, ImageProduct>) {
  const filenames = new Map<string, number>();
  const productIds = new Map<number, number>();
  for (const row of rows.filter(row => row.selected && row.status !== 'uploaded')) {
    const key = filenameKey(row.file.name);
    filenames.set(key, (filenames.get(key) || 0) + 1);
    if (row.productId !== null) productIds.set(row.productId, (productIds.get(row.productId) || 0) + 1);
  }
  return new Map(rows.map(row => [row.id,
    baseProblem(row, products)
    || (row.selected && (filenames.get(filenameKey(row.file.name)) || 0) > 1 ? 'Duplicate filename. Deselect or remove the other file.' : '')
    || (row.selected && row.productId !== null && (productIds.get(row.productId) || 0) > 1 ? 'Two selected images target this medicine. Keep one primary image.' : ''),
  ]));
}

export function ProductImageImporter({products, account, onSaved}: ProductImageImporterProps) {
  const inputId = useId();
  const panelId = useId();
  const csvId = useId();
  const [open, setOpen] = useState(false);
  const [batch, setBatch] = useState<{account: string; rows: ImportRow[]}>({account, rows: []});
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState({done: 0, total: 0});
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const csvInput = useRef<HTMLInputElement>(null);
  const urls = useRef(new Set<string>());
  const mounted = useRef(false);
  const generation = useRef(0);
  const edits = useRef(0);
  const csvSequence = useRef(0);
  const stopRequested = useRef(false);
  const running = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const latestAccount = useRef(account);
  const savedCallback = useRef(onSaved);
  latestAccount.current = account;
  savedCallback.current = onSaved;
  const rows = batch.account === account ? batch.rows : [];
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const activeProducts = products.filter(product => !product.archived) as ImageProduct[];
  const productMap = new Map(activeProducts.map(product => [product.id, product]));
  const productsRef = useRef(productMap);
  productsRef.current = productMap;
  const problems = rowProblems(rows, productMap);
  const selected = rows.filter(row => row.selected && row.status !== 'uploaded');
  const blocked = selected.filter(row => problems.get(row.id));
  const uploaded = rows.filter(row => row.status === 'uploaded').length;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
      stopRequested.current = true;
      controller.current?.abort();
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current.clear();
    };
  }, []);

  useEffect(() => {
    generation.current += 1;
    controller.current?.abort();
    running.current = false;
    stopRequested.current = true;
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear();
    setBatch({account, rows: []});
    setBusy(false);
    setReviewed(false);
    setNotice('');
    setError('');
    setProgress({done: 0, total: 0});
  }, [account]);

  // A cancelled or interrupted request may have reached the server. Its stable
  // upload ID lets a refreshed catalog identify a completed attachment safely.
  useEffect(() => {
    setBatch(previous => previous.account !== account ? previous : {...previous, rows: previous.rows.map(row => {
      const product = row.productId === null ? undefined : productsRef.current.get(row.productId);
      return row.status !== 'uploading' && row.status !== 'uploaded' && product?.imageId === row.uploadId
        ? {...row, status: 'uploaded', selected: false, expectedImageId: row.uploadId, error: '', productSnapshot: row.productSnapshot ? {...row.productSnapshot, imageId: product.imageId, imageUrl: product.imageUrl, imageAlt: product.imageAlt} : null}
        : row;
    })});
  }, [account, products]);

  function updateRow(id: string, patch: Partial<ImportRow>, changed = true) {
    if (changed) {edits.current += 1; setReviewed(false);}
    setBatch(previous => previous.account !== account ? previous : {...previous, rows: previous.rows.map(row => row.id === id ? {...row, ...patch} : row)});
  }

  function addFiles(files: File[]) {
    if (running.current) return;
    setError('');
    setNotice('');
    if (rowsRef.current.length + files.length > MAX_IMAGE_IMPORT_FILES) {
      setError(`Choose at most ${MAX_IMAGE_IMPORT_FILES} files per batch. Remove files or start a new batch first.`);
      return;
    }
    const additions = files.map(file => {
      const suggested = suggestImageProduct(file.name, activeProducts);
      const product = suggested.productId === null ? undefined : productMap.get(suggested.productId);
      const preview = !fileError(file) ? URL.createObjectURL(file) : '';
      if (preview) urls.current.add(preview);
      return {
        id: crypto.randomUUID(), file, preview, productId: suggested.productId, productSnapshot: snapshotProduct(product),
        expectedImageId: imageId(product), altText: altFor(product), match: reasonLabel(suggested.reason),
        selected: !!product && !fileError(file), replaceConfirmed: false, status: 'ready' as const,
        error: '', uploadId: crypto.randomUUID(), search: '',
      };
    });
    edits.current += 1;
    setBatch(previous => ({account, rows: [...(previous.account === account ? previous.rows : []), ...additions]}));
    setReviewed(false);
    setOpen(true);
    if (fileInput.current) fileInput.current.value = '';
  }

  function chooseProduct(row: ImportRow, value: string) {
    const productId = value ? Number(value) : null;
    const product = productId === null ? undefined : productMap.get(productId);
    updateRow(row.id, {productId, productSnapshot: snapshotProduct(product), expectedImageId: imageId(product), altText: altFor(product), replaceConfirmed: false,
      match: 'Manually selected', status: 'ready', error: '', uploadId: crypto.randomUUID()});
  }

  function removeRow(row: ImportRow) {
    edits.current += 1;
    if (row.preview) {URL.revokeObjectURL(row.preview); urls.current.delete(row.preview);}
    setBatch(previous => ({account, rows: previous.rows.filter(item => item.id !== row.id)}));
    setReviewed(false);
  }

  function clearBatch() {
    edits.current += 1;
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear();
    setBatch({account, rows: []});
    setNotice(''); setError(''); setReviewed(false); setProgress({done: 0, total: 0});
  }

  function selectReady() {
    edits.current += 1;
    const candidates = rows.map(row => ({...row, selected: row.status !== 'uploaded' && !baseProblem(row, productMap)}));
    const validation = rowProblems(candidates, productMap);
    setBatch({account, rows: candidates.map(row => ({...row, selected: row.selected && !validation.get(row.id)}))});
    setReviewed(false);
  }

  function downloadTemplate() {
    const content = buildImageManifestTemplate(activeProducts.slice(0, MAX_IMAGE_IMPORT_FILES));
    const url = URL.createObjectURL(new Blob([content], {type: 'text/csv;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url; link.download = 'osudh24-product-images.csv'; link.click();
    URL.revokeObjectURL(url);
    if (activeProducts.length > MAX_IMAGE_IMPORT_FILES) setNotice(`The template includes the first ${MAX_IMAGE_IMPORT_FILES} active medicines. Import up to ${MAX_IMAGE_IMPORT_FILES} images in each batch.`);
  }

  async function applyCsv(file?: File) {
    if (!file || running.current) return;
    const requestGeneration = generation.current;
    const editVersion = edits.current;
    const requestSequence = ++csvSequence.current;
    const forAccount = account;
    const current = () => mounted.current && latestAccount.current === forAccount && generation.current === requestGeneration && edits.current === editVersion && csvSequence.current === requestSequence;
    setError(''); setNotice('');
    try {
      if (file.size > 128 * 1024) throw new Error('Choose a CSV mapping file of up to 128 KB.');
      const manifest = parseImageManifest(await file.text());
      if (!current()) return;
      for (const entry of manifest) if (!productsRef.current.has(entry.productId)) throw new Error(`Product #${entry.productId} is unavailable. Map images only to active medicines.`);
      const byName = new Map(manifest.map(entry => [entry.filename, entry]));
      const currentRows = rowsRef.current;
      const matched = currentRows.filter(row => byName.has(row.file.name) && row.status !== 'uploaded').length;
      if (!matched) throw new Error('No CSV filenames match the selected image files. Choose the images first and check their exact filenames.');
      edits.current += 1;
      setBatch(previous => ({account: forAccount, rows: previous.rows.map(row => {
        const entry = byName.get(row.file.name);
        if (!entry || row.status === 'uploaded') return row;
        const product = productsRef.current.get(entry.productId);
        return {...row, productId: entry.productId, productSnapshot: snapshotProduct(product), expectedImageId: imageId(product), altText: entry.altText || altFor(product),
          match: 'Linked from CSV — review before upload', selected: !fileError(row.file), replaceConfirmed: false,
          status: 'ready', error: '', uploadId: crypto.randomUUID()};
      })}));
      setReviewed(false);
      setNotice(`Applied CSV links to ${matched} ${matched === 1 ? 'image' : 'images'}. Review the medicine and pack size in each selected row.`);
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : 'The CSV mapping could not be read.');
    } finally {if (csvInput.current) csvInput.current.value = '';}
  }

  async function uploadSelected() {
    if (running.current || !reviewed || !selected.length || blocked.length) return;
    const jobs = selected.map(row => ({...row}));
    const forAccount = account;
    const requestGeneration = ++generation.current;
    const current = () => mounted.current && latestAccount.current === forAccount && generation.current === requestGeneration;
    running.current = true; stopRequested.current = false;
    setBusy(true); setError(''); setNotice(''); setProgress({done: 0, total: jobs.length});
    let saved = 0, failed = 0, attempted = 0;
    try {
      for (const row of jobs) {
        if (!current() || stopRequested.current) break;
        attempted += 1;
        updateRow(row.id, {status: 'uploading', error: ''}, false);
        const pending = new AbortController(); controller.current = pending;
        let timedOut = false;
        const timeout = setTimeout(() => {timedOut = true; pending.abort();}, 55000);
        try {
          if (!row.productSnapshot) throw new Error('Choose and review a medicine before uploading.');
          const expectedIdentity = await productImageIdentity(row.productSnapshot);
          if (!current()) return;
          if (pending.signal.aborted) throw new Error('Upload stopped.');
          const response = await fetch(`/api/admin/products/${row.productId}/image`, {
            method: 'PUT', credentials: 'same-origin', signal: pending.signal,
            headers: {'Content-Type': mime(row.file), 'X-Account-Id': forAccount, 'X-Image-Upload-Id': row.uploadId,
              'X-Expected-Image-Id': row.expectedImageId, 'X-Expected-Product-Identity': expectedIdentity, 'X-Image-Filename': encodeURIComponent(row.file.name), 'X-Image-Alt': encodeURIComponent(row.altText.trim())},
            body: row.file,
          });
          const body: {item?: Product & {imageId?: string}; error?: unknown} = await response.json();
          if (!response.ok) {
            if (response.status === 401 || response.status === 403) stopRequested.current = true;
            throw new Error(safeError(body.error));
          }
          if (body.item?.id !== row.productId || body.item.imageId !== row.uploadId) throw new Error('The upload response could not be confirmed. Retry this file to check its saved status.');
          if (!current()) return;
          saved += 1;
          updateRow(row.id, {status: 'uploaded', selected: false, error: '', expectedImageId: row.uploadId,
            productSnapshot: {...row.productSnapshot, imageId: body.item.imageId, imageUrl: body.item.imageUrl, imageAlt: body.item.imageAlt}}, false);
        } catch (cause) {
          if (!current()) return;
          failed += 1;
          const message = timedOut ? 'Upload timed out. Retry this file to check or finish saving it.'
            : stopRequested.current && pending.signal.aborted ? 'Upload stopped. Retry this file to check or finish saving it.'
              : cause instanceof Error ? cause.message : 'The image could not be saved. Please retry.';
          updateRow(row.id, {status: 'failed', error: message}, false);
        } finally {clearTimeout(timeout); if (controller.current === pending) controller.current = null;}
        if (current()) setProgress({done: attempted, total: jobs.length});
      }
      if (current()) {
        setNotice(`${saved} ${saved === 1 ? 'image linked' : 'images linked'}${failed ? `; ${failed} need a retry` : ''}.${stopRequested.current ? ' Stopped before starting the remaining files.' : ''}`);
        if (attempted) {
          try {await savedCallback.current();}
          catch {if (current()) setError('The upload finished, but the catalog could not refresh. Refresh the catalog before changing image links.');}
        }
      }
    } finally {
      if (current()) {running.current = false; setBusy(false); setReviewed(false);}
    }
  }

  async function removeCurrentImage(row: ImportRow) {
    const product = row.productSnapshot;
    if (running.current || !product?.imageId || !window.confirm(`Remove the current product image for ${product.name} (${product.size})?`)) return;
    if (identityChanged(row, productMap.get(product.id))) {
      setError('Medicine details changed. Refresh this link and review the current medicine before removing its image.');
      return;
    }
    const forAccount = account;
    const requestGeneration = ++generation.current;
    const current = () => mounted.current && latestAccount.current === forAccount && generation.current === requestGeneration;
    const pending = new AbortController(); controller.current = pending; running.current = true;
    const timeout = setTimeout(() => pending.abort(), 30000);
    setBusy(true); setError(''); setNotice(''); setProgress({done: 0, total: 0});
    try {
      const expectedIdentity = await productImageIdentity(product);
      if (!current()) return;
      if (pending.signal.aborted) throw new Error('The operation was stopped. Refresh the catalog to check its current image.');
      const response = await fetch(`/api/admin/products/${product.id}/image`, {method: 'DELETE', credentials: 'same-origin', signal: pending.signal,
        headers: {'X-Account-Id': forAccount, 'X-Expected-Image-Id': product.imageId, 'X-Expected-Product-Identity': expectedIdentity}});
      const body = await response.json() as {error?: unknown};
      if (!response.ok) throw new Error(safeError(body.error));
      if (!current()) return;
      updateRow(row.id, {expectedImageId: 'none', replaceConfirmed: false, status: 'ready', selected: false, error: '', uploadId: crypto.randomUUID(),
        productSnapshot: {...product, imageId: undefined, imageUrl: undefined, imageAlt: undefined}}, false);
      await savedCallback.current();
      if (current()) setNotice(`Removed the current image for ${product.name}.`);
    } catch (cause) {if (current()) setError(cause instanceof Error ? cause.message : 'The current image could not be removed.');}
    finally {clearTimeout(timeout); if (controller.current === pending) controller.current = null; if (current()) {running.current = false; setBusy(false); setReviewed(false);}}
  }

  return <section className="image-import" aria-label="Bulk product image importer">
    <button type="button" className="image-import-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
      <ImagePlus size={20} /><span><strong>Bulk import product images</strong><small>Upload, review and link photos to your medicines</small></span><ChevronDown size={19} className={open ? 'image-import-chevron open' : 'image-import-chevron'} />
    </button>
    <div id={panelId} hidden={!open} className="image-import-panel">
      <p className="image-import-intro">Choose up to {MAX_IMAGE_IMPORT_FILES} JPG, PNG or WebP images, up to 4 MB each. Product IDs and exact names suggest a match. Check the medicine, composition and pack size before uploading.</p>
      <div className={`image-import-drop ${dragging ? 'dragging' : ''}`} onDragOver={event => {event.preventDefault(); if (!busy) setDragging(true);}}
        onDragLeave={() => setDragging(false)} onDrop={event => {event.preventDefault(); setDragging(false); if (!busy) addFiles(Array.from(event.dataTransfer.files));}}>
        <UploadCloud size={25} /><div><strong>Drop product images here</strong><p>Or choose files from your computer.</p></div>
        <input ref={fileInput} id={inputId} type="file" multiple accept={ACCEPT} disabled={busy} onChange={event => addFiles(Array.from(event.target.files || []))} />
        <button type="button" className="admin-primary" disabled={busy} onClick={() => fileInput.current?.click()}>Choose images</button>
      </div>
      <div className="image-import-tools">
        <button type="button" className="admin-secondary" disabled={busy || !rows.length} onClick={() => csvInput.current?.click()}><FileSpreadsheet size={16} />Apply CSV links</button>
        <input ref={csvInput} id={csvId} type="file" accept=".csv,text/csv" aria-label="Image mapping CSV" disabled={busy} hidden onChange={event => void applyCsv(event.target.files?.[0])} />
        <button type="button" className="admin-secondary" disabled={busy || !activeProducts.length} onClick={downloadTemplate}>Download CSV template</button>
        <span>CSV columns: <code>filename, product_id, alt_text</code></span>
      </div>
      {error && <p className="image-import-error" role="alert">{error}</p>}
      {notice && <p className="image-import-notice" role="status">{notice}</p>}
      {rows.length > 0 && <>
        <div className="image-import-batch-heading"><p><strong>{rows.length} {rows.length === 1 ? 'file' : 'files'}</strong> · {selected.length} selected · {uploaded} linked</p><div>
          <button type="button" disabled={busy} onClick={selectReady}>Select ready files</button>
          <button type="button" disabled={busy} onClick={() => {edits.current += 1; setBatch({account, rows: rows.map(row => ({...row, selected: false}))}); setReviewed(false);}}>Deselect all</button>
          <button type="button" disabled={busy} onClick={clearBatch}>Clear batch</button>
        </div></div>
        <div className="image-import-rows">
          {rows.map((row, index) => {
            const currentProduct = row.productId === null ? undefined : productMap.get(row.productId);
            const product = row.productSnapshot;
            const search = row.search.toLocaleLowerCase('en-US').trim();
            const matches = activeProducts.filter(item => !search || `${item.id} ${item.name} ${item.brand || ''} ${item.size} ${(item.composition || []).join(' ')}`.toLocaleLowerCase('en-US').includes(search));
            const choices = matches.slice(0, 100);
            if (currentProduct && !choices.some(item => item.id === currentProduct.id)) choices.unshift(currentProduct);
            const problem = problems.get(row.id);
            const linked = row.status === 'uploaded';
            const label = `${row.file.name}, file ${index + 1}`;
            return <article key={row.id} className={`image-import-row ${linked ? 'linked' : ''}`}>
              <div className="image-import-file">
                <label className="image-import-checkbox"><input type="checkbox" checked={row.selected} disabled={busy || linked} onChange={event => updateRow(row.id, {selected: event.target.checked})} aria-label={`Select ${label}`} />{linked ? <CheckCircle2 size={16} /> : <span>Include</span>}</label>
                <div className="image-import-thumbnail">{row.preview ? <img src={row.preview} alt={`Preview of ${row.file.name}`} loading="lazy" /> : <ImagePlus size={25} />}</div>
                <strong title={row.file.name}>{row.file.name}</strong><small>{(row.file.size / 1024 / 1024).toFixed(2)} MB</small>
              </div>
              <div className="image-import-link">
                <label className="image-import-picker-search"><Search size={15} /><input type="search" placeholder="Find medicine by name or ID" aria-label={`Find medicine for ${label}`} maxLength={120} value={row.search} disabled={busy || linked} onChange={event => updateRow(row.id, {search: event.target.value}, false)} /></label>
                <label htmlFor={`${inputId}-${row.id}`}>Link to medicine</label>
                <select id={`${inputId}-${row.id}`} aria-label={`Medicine for ${label}`} value={row.productId ?? ''} disabled={busy || linked} onChange={event => chooseProduct(row, event.target.value)}>
                  <option value="">Choose a medicine…</option>
                  {row.productId !== null && !currentProduct && <option value={row.productId}>Unavailable medicine #{row.productId}{product ? ` · ${product.name}` : ''}</option>}
                  {choices.map(item => <option key={item.id} value={item.id}>{productLabel(item.id === row.productId && product ? product : item)}</option>)}
                </select>
                {matches.length > 100 && <small className="image-import-match">Showing the first 100 matches. Type a name or ID to narrow the list.</small>}
                <small className="image-import-match">{row.match}</small>
                {product && <div className="image-import-product-details"><strong>#{product.id} · {product.name}</strong><span>Pack: {product.size}{product.brand ? ` · Brand: ${product.brand}` : ''}</span>{!!product.composition?.length && <span>Composition: {product.composition.join(' + ')}</span>}</div>}
                <label htmlFor={`${inputId}-alt-${row.id}`}>Image description</label>
                <input id={`${inputId}-alt-${row.id}`} value={row.altText} maxLength={240} disabled={busy || linked} placeholder="Medicine name and pack size" onChange={event => updateRow(row.id, {altText: event.target.value, uploadId: crypto.randomUUID(), error: '', status: 'ready'})} />
              </div>
              <div className="image-import-row-state">
                {product?.imageUrl && <div className="image-import-current"><span>Current image</span><img src={product.imageUrl} alt={product.imageAlt || product.name} loading="lazy" />
                  {!linked && <label className="image-import-checkbox"><input type="checkbox" checked={row.replaceConfirmed} disabled={busy} onChange={event => updateRow(row.id, {replaceConfirmed: event.target.checked})} />Replace this image</label>}
                  <button type="button" disabled={busy} onClick={() => void removeCurrentImage(row)}>Remove current image</button>
                </div>}
                {row.status === 'uploading' ? <p className="image-import-saving" role="status"><LoaderCircle size={16} />Uploading…</p>
                  : linked ? <p className="image-import-linked"><CheckCircle2 size={16} />Linked successfully</p>
                    : <p className={row.error || problem ? 'image-import-row-error' : 'image-import-ready'}>{row.error || problem || 'Ready for review'}</p>}
                {currentProduct && (identityChanged(row, currentProduct) || (imageId(currentProduct) !== row.expectedImageId && currentProduct.imageId !== row.uploadId)) && <button type="button" disabled={busy} onClick={() => updateRow(row.id, {productSnapshot: snapshotProduct(currentProduct), expectedImageId: imageId(currentProduct), altText: altFor(currentProduct), replaceConfirmed: false, error: '', status: currentProduct.imageId === row.uploadId ? 'uploaded' : 'ready', uploadId: currentProduct.imageId === row.uploadId ? row.uploadId : crypto.randomUUID()})}>Refresh this link</button>}
                <button type="button" className="image-import-remove" disabled={busy} aria-label={`Remove ${label} from batch`} onClick={() => removeRow(row)}><Trash2 size={14} />Remove file</button>
              </div>
            </article>;
          })}
        </div>
        <div className="image-import-footer">
          {busy && progress.total > 0 && <div className="image-import-progress" role="status"><span>{progress.done} of {progress.total} files processed</span><progress max={progress.total} value={progress.done} /></div>}
          <label className="image-import-review"><input type="checkbox" checked={reviewed} disabled={busy || !selected.length || !!blocked.length} onChange={event => setReviewed(event.target.checked)} /><span>I checked the medicine, composition and pack size for each selected image.</span></label>
          {blocked.length > 0 && <p className="image-import-row-error">Resolve the issues in {blocked.length} selected {blocked.length === 1 ? 'row' : 'rows'}, or deselect those files.</p>}
          <div className="image-import-footer-actions"><span>One primary image per medicine. Successful uploads stay saved if another file fails.</span>
            {busy ? <button type="button" className="admin-secondary" onClick={() => {stopRequested.current = true; controller.current?.abort();}}>{progress.total ? 'Stop remaining uploads' : 'Stop current operation'}</button>
              : <button type="button" className="admin-primary" disabled={!reviewed || !selected.length || !!blocked.length} onClick={() => void uploadSelected()}><UploadCloud size={16} />Upload selected images ({selected.length})</button>}
          </div>
        </div>
      </>}
      {!activeProducts.length && <p className="image-import-intro">Add an active medicine to the catalog before linking images.</p>}
    </div>
  </section>;
}
