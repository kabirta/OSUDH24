import { DeliveryAreas } from "./delivery-areas";
import { ProductImageImporter } from "./product-image-importer";
import { useEffect, useRef, useState } from "react";
import {
  MapPin,
  LayoutDashboard,
  Package,
  ShoppingBag,
  Stethoscope,
  CalendarDays,
  FileText,
  Search,
  Plus,
  ArrowUpRight,
  LogOut,
  RefreshCw,
  X,
} from "lucide-react";
import { useBackend } from "../lib/use-backend";
import { AuthPanel } from "./auth";
import {money} from "../lib/product-display";
import type {
  Product,
  Doctor,
  Order,
  Appointment,
  Prescription,
  Profile,
  DeliveryArea,
} from "../lib/types";
import "./admin.css";

type Catalog = (Product | Doctor) & { archived?: boolean };
type Review = Prescription & {
  profile: Profile;
  status: string;
  notes: string;
};
type Section = "deliveryAreas" | "products" | "doctors" | "orders" | "appointments" | "prescriptions";
type ProductPage = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasPrevious: boolean;
  hasNext: boolean;
  query: string;
};
type Data = {
  deliveryAreas: DeliveryArea[];
  products: Catalog[];
  doctors: Catalog[];
  orders: Order[];
  appointments: Appointment[];
  prescriptions: Review[];
  counts: Record<Section, number>;
  productPagination: ProductPage;
};
const sections = [
  { id: "products", label: "Products", icon: Package },
  { id: "orders", label: "Orders", icon: ShoppingBag },
  { id: "doctors", label: "Doctors", icon: Stethoscope },
  { id: "appointments", label: "Appointments", icon: CalendarDays },
  { id: "prescriptions", label: "Prescriptions", icon: FileText },
  { id: "deliveryAreas", label: "Delivery areas", icon: MapPin },
] as const;
const blankProduct = {
  name: "",
  type: "Vitamins & supplements",
  size: "",
  price: 0,
  old: 1,
  color: "green",
  label: "",
  sub: "",
  brand: "",
  manufacturer: "",
  composition: "",
  aliases: "",
  description: "",
  orderable: true,
  archived: false,
};
const blankDoctor = {
  name: "",
  specialty: "",
  qualification: "",
  experience: 0,
  fee: 0,
  languages: "",
  about: "",
  initials: "",
  archived: false,
};
const metadataFields = ["brand", "manufacturer", "composition", "aliases"];
const listMetadataFields = ["composition", "aliases"];
const managedImageFields = ["imageId", "imageUrl", "imageAlt"];
const sourceFields = ["source", "sourceImageId", "sourceImageUrl", "sourceImageAlt"];
type Editor = Record<string, string | number | boolean>;

function metadataListText(value: unknown) {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
      .map(entry => /[,"\r\n]/.test(entry) ? `"${entry.replaceAll('"', '""')}"` : entry)
      .join(", ")
    : "";
}

function metadataListValues(value: string) {
  const values: string[] = [];
  let current = "", quoted = false, afterQuote = false;
  const push = () => {
    if (current.trim()) values.push(current.trim());
    current = "";
    afterQuote = false;
  };
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (quoted) {
      if (char === '"') {
        if (value[index + 1] === '"') {current += '"'; index += 1;}
        else {quoted = false; afterQuote = true;}
      } else current += char;
    } else if (char === ",") push();
    else if (afterQuote) {
      if (char.trim()) throw new Error("Separate composition and alias entries with commas. Put entries containing commas inside double quotes.");
    } else if (char === '"' && !current.trim()) {current = ""; quoted = true;}
    else current += char;
  }
  if (quoted) throw new Error("Close the double quote in the composition or search aliases field.");
  push();
  return values;
}

function catalogEditor(item: Record<string, unknown>, product: boolean): Editor {
  return {
    archived: false,
    ...item,
    ...(product ? {
      brand: typeof item.brand === "string" ? item.brand : "",
      manufacturer: typeof item.manufacturer === "string" ? item.manufacturer : "",
      composition: metadataListText(item.composition),
      aliases: metadataListText(item.aliases),
      description: typeof item.description === "string" ? item.description : "",
      orderable: item.orderable !== false,
      price: typeof item.price === "number" ? item.price : "",
      old: typeof item.old === "number" ? item.old : "",
    } : {}),
  } as Editor;
}

function catalogPayload(editing: Editor, product: boolean) {
  return product ? {
    ...Object.fromEntries(Object.entries(editing).filter(([key]) => !sourceFields.includes(key))),
    price: editing.price === "" ? null : Number(editing.price),
    old: editing.old === "" ? null : Number(editing.old),
    composition: metadataListValues(String(editing.composition || "")),
    aliases: metadataListValues(String(editing.aliases || "")),
  } : editing;
}

async function request<T>(
  path: string,
  account: string,
  body?: unknown,
  method = "GET",
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/admin${path}`, {
    method,
    credentials: "same-origin",
    headers: {
      "X-Account-Id": account,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Request failed.");
  return value;
}
export default function Admin() {
  const {
    state,
    actions,
    busy: authBusy,
    loading,
    error: connectionError,
  } = useBackend();
  const account = state.auth.user?.id || "";
  const currentAccount = useRef(account);
  currentAccount.current = account;
  const [storedData, setData] = useState<Data | null>(null),
    [dataAccount, setDataAccount] = useState(""),
    [section, setSection] = useState<Section>("products"),
    [query, setQuery] = useState("");
  const [productRequest, setProductRequest] = useState({page: 1, query: ""});
  const productRequestRef = useRef(productRequest);
  productRequestRef.current = productRequest;
  const [loadedProductRequest, setLoadedProductRequest] = useState("");
  const [productsLoading, setProductsLoading] = useState(false);
  const loadVersion = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const lastAccount = useRef(account);
  const mounted = useRef(true);
  const data = dataAccount === account ? storedData : null;
  const productRequestKey = JSON.stringify(productRequest);
  const productsReady = Boolean(data) && loadedProductRequest === productRequestKey;
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Editor | null>(null);
  const editorOpen = Boolean(editing);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      loadVersion.current += 1;
      loadController.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!editorOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>(".admin-editor");
    const controls = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input, select, textarea, a[href]",
        ) || [],
      );
    controls()[0]?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) setEditing(null);
      if (event.key !== "Tab") return;
      const fields = controls(),
        first = fields[0],
        last = fields.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [editorOpen, busy]);
  async function refresh() {
    const forAccount = currentAccount.current;
    if (!forAccount) return;
    const requested = productRequestRef.current;
    const requestedKey = JSON.stringify(requested);
    const version = ++loadVersion.current;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setProductsLoading(true);
    setError("");
    const current = () => mounted.current && currentAccount.current === forAccount && loadVersion.current === version;
    try {
      const params = new URLSearchParams({page: String(requested.page), pageSize: "100"});
      if (requested.query) params.set("q", requested.query);
      const refreshed = await request<Data>(`?${params}`, forAccount, undefined, "GET", controller.signal);
      if (current()) {
        setData(refreshed);
        setDataAccount(forAccount);
        setLoadedProductRequest(requestedKey);
      }
    } catch (cause) {
      if (current() && !controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Unable to load products.");
        throw cause;
      }
    } finally {
      if (current()) setProductsLoading(false);
    }
  }
  useEffect(() => {
    if (lastAccount.current !== account) {
      lastAccount.current = account;
      setData(null);
      setDataAccount("");
      setLoadedProductRequest("");
      setError("");
      setNotice("");
      setBusy(false);
      setEditing(null);
      setQuery("");
      if (productRequest.page !== 1 || productRequest.query) {
        setProductRequest({page: 1, query: ""});
        return;
      }
    }
    if (account) void refresh().catch(() => {});
    else setProductsLoading(false);
    return () => {
      loadVersion.current += 1;
      loadController.current?.abort();
    };
  }, [account, productRequest]);
  async function perform(
    action: () => Promise<unknown>,
    message = "Changes saved.",
  ) {
    const forAccount = currentAccount.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (!mounted.current || currentAccount.current !== forAccount) return false;
      await refresh();
      if (mounted.current && currentAccount.current === forAccount) setNotice(message);
      return true;
    } catch (cause) {
      if (mounted.current && currentAccount.current === forAccount)
        setError(cause instanceof Error ? cause.message : "Unable to save changes.");
      return false;
    } finally {
      if (mounted.current && currentAccount.current === forAccount) setBusy(false);
    }
  }
  const title = sections.find((item) => item.id === section)!.label;
  const rows = section === "products" ? (productsReady ? data!.products : []) :
    data?.[section].filter((row) =>
      JSON.stringify(row).toLowerCase().includes(query.toLowerCase()),
    ) || [];
  const productPage = data?.productPagination;
  const productStart = productPage && productPage.total ? (productPage.page - 1) * productPage.pageSize + 1 : 0;
  const productEnd = productPage ? Math.min(productPage.page * productPage.pageSize, productPage.total) : 0;
  return (
    <div className="admin-app">
      <aside className="admin-sidebar">
        <a href="/" className="admin-brand">
          <img src="/osudh24-logo.png" alt="Osudh24" />
          <span>ADMIN CONSOLE</span>
        </a>
        <div className="admin-workspace">
          <LayoutDashboard size={19} />
          <span>
            Care operations<small>Manage your everyday business</small>
          </span>
        </div>
        <nav aria-label="Admin sections">
          {sections.map((item) => (
            <button
              key={item.id}
              className={section === item.id ? "selected" : ""}
              onClick={() => {
                setSection(item.id);
                setQuery(item.id === "products" ? productRequest.query : "");
                setEditing(null);
              }}
            >
              <item.icon size={19} />
              {item.label}
              <span>{data?.counts[item.id] ?? "—"}</span>
            </button>
          ))}
        </nav>
        <a className="admin-store" href="/">
          Open storefront <ArrowUpRight size={17} />
        </a>
        <p className="admin-footnote">
          Osudh24 operations
          <br />A little care, at every step.
        </p>
      </aside>
      <div className="admin-main">
        <div className="admin-topbar">
          <span>
            Workspace / <b>{title}</b>
          </span>
          {account && (
            <button
              disabled={busy || authBusy}
              onClick={() => {
                setData(null);
                void actions
                  .signOut()
                  .catch((cause) => setError(cause.message));
              }}
            >
              <LogOut size={16} /> Sign out
            </button>
          )}
        </div>
        <main className="admin-content">
          <div className="admin-heading">
            <div>
              <span className="admin-kicker">OSUDH24 · OPERATIONS</span>
              <h1>{account ? title : "Welcome to your admin console"}</h1>
              <p>Keep your catalog and care services running smoothly.</p>
            </div>
            {data && (
              <button
                className="admin-secondary"
                disabled={busy || productsLoading}
                onClick={() => void perform(async () => {}, "Data refreshed.")}
              >
                <RefreshCw size={16} /> Refresh
              </button>
            )}
          </div>
          {(error || connectionError) && (
            <div className="admin-alert" role="alert">
              {error || connectionError}
            </div>
          )}
          {notice && (
            <div className="admin-notice" role="status">
              {notice}
            </div>
          )}
          {loading ? (
            <p role="status">Loading your account…</p>
          ) : !account ? (
            <div className="admin-login">
              <AuthPanel
                state={state}
                actions={actions}
                busy={authBusy}
                onSuccess={() => {}}
              />
              <p>Sign in with your authorized administrator account.</p>
            </div>
          ) : !data ? (
            <div className="admin-card">
              <h2>
                {error ? "Administrator access required" : "Loading workspace…"}
              </h2>
              <p>
                Access is controlled by the server’s ADMIN_USER_IDS or
                ADMIN_GOOGLE_EMAILS setting.
              </p>
              <p>
                Your account ID: <code>{account}</code>
              </p>
              <button disabled={productsLoading} onClick={() => void perform(async () => {})}>Retry</button>
            </div>
          ) : (
            <>
              <div className="admin-stats">
                {sections.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      setSection(item.id);
                      setQuery(item.id === "products" ? productRequest.query : "");
                    }}
                  >
                    <item.icon size={20} />
                    <strong>{data.counts[item.id]}</strong>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
              <section className="admin-card">
                {section === "deliveryAreas" ? (
                  <DeliveryAreas
                    key={JSON.stringify(data.deliveryAreas)}
                    areas={data.deliveryAreas}
                    busy={busy}
                    onSave={(areas) =>
                      perform(
                        () =>
                          request("/delivery-areas", account, { areas }, "PUT"),
                        "Delivery areas saved.",
                      )
                    }
                  />
                ) : (
                  <>
                    <div className="admin-toolbar">
                      <div>
                        <h2>{title} directory</h2>
                        <p>
                          {section === "products"
                            ? productsReady && productPage
                              ? `${productPage.total.toLocaleString("en-IN")} matching products · ${data.counts.products.toLocaleString("en-IN")} in catalog`
                              : "Search by name, ID, brand or composition."
                            : `${rows.length} records · Changes are saved to your database`}
                        </p>
                      </div>
                      <form className="admin-search" role="search" onSubmit={(event) => {
                        event.preventDefault();
                        if (section === "products") {
                          setNotice("");
                          setEditing(null);
                          setProductRequest({page: 1, query: query.trim()});
                        }
                      }}>
                        <Search size={17} />
                        <input
                          aria-label={`Search ${title}`}
                          placeholder={section === "products" ? "Name, ID, brand or composition" : `Search ${title.toLowerCase()}…`}
                          value={query}
                          maxLength={section === "products" ? 200 : undefined}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                        {section === "products" && <button className="admin-secondary" type="submit" disabled={busy}>Search</button>}
                      </form>
                      {["products", "doctors"].includes(section) && (
                        <button
                          className="admin-primary"
                          disabled={busy}
                          onClick={() =>
                            setEditing({
                              ...(section === "products"
                                ? blankProduct
                                : blankDoctor),
                            })
                          }
                        >
                          <Plus size={16} /> Add{" "}
                          {section === "products" ? "product" : "doctor"}
                        </button>
                      )}
                    </div>
                    {section === "products" && productPage && (
                      <div className="admin-toolbar" aria-label="Product pages">
                        <p role="status">
                          {productsLoading ? "Loading products…" : productsReady
                            ? `${productStart.toLocaleString("en-IN")}–${productEnd.toLocaleString("en-IN")} of ${productPage.total.toLocaleString("en-IN")} · Page ${productPage.page} of ${productPage.totalPages}`
                            : "Search products or refresh to retry."}
                        </p>
                        <button className="admin-secondary" disabled={busy || productsLoading || !productsReady || !productPage.hasPrevious} onClick={() => {
                          setEditing(null);
                          setProductRequest({page: productPage.page - 1, query: productRequest.query});
                        }}>Previous</button>
                        <button className="admin-secondary" disabled={busy || productsLoading || !productsReady || !productPage.hasNext} onClick={() => {
                          setEditing(null);
                          setProductRequest({page: productPage.page + 1, query: productRequest.query});
                        }}>Next</button>
                        <p>Search the catalog to find a product. Image imports apply to this page.</p>
                      </div>
                    )}
                    {section === "products" && productsReady && (
                      <ProductImageImporter key={`${account}:${loadedProductRequest}`} products={data.products as (Product & {archived?: boolean})[]} account={account} onSaved={refresh} />
                    )}
                    <div className="admin-table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>
                              {section === "products" || section === "doctors"
                                ? "Name / details"
                                : "Reference / details"}
                            </th>
                            <th>
                              {section === "products" || section === "doctors"
                                ? "Price / fee"
                                : "Customer / patient"}
                            </th>
                            <th>Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row) => {
                            const item = row as unknown as Record<
                              string,
                              unknown
                            >;
                            const id = String(item.id);
                            const catalog =
                              section === "products" || section === "doctors";
                            const prescription = row as Review;
                            return (
                              <tr key={id}>
                                <td>
                                  <strong>
                                    {String(
                                      item.name ||
                                        (section === "appointments"
                                          ? `${item.date} · ${item.time}`
                                          : id),
                                    )}
                                  </strong>
                                  <small>
                                    {catalog
                                      ? String(item.type || item.specialty)
                                      : section === "orders"
                                        ? (row as Order).items
                                            .map(
                                              (i) =>
                                                `${i.name} × ${i.quantity}`,
                                            )
                                            .join(", ")
                                        : section === "appointments"
                                          ? data.doctors.find(
                                              (d) => d.id === item.doctorId,
                                            )?.name
                                          : new Date(
                                              prescription.createdAt,
                                            ).toLocaleDateString("en-IN")}
                                  </small>
                                  {section === "orders" && (
                                    <small>{String(item.address)}</small>
                                  )}
                                  {section === "products" && Boolean(item.brand) && (
                                    <small>Brand: {String(item.brand)}</small>
                                  )}
                                  {section === "products" && Boolean(item.imageId) && (
                                    <small>Product image linked</small>
                                  )}
                                  {section === "prescriptions" &&
                                    prescription.notes && (
                                      <small>{prescription.notes}</small>
                                    )}
                                </td>
                                <td>
                                  {catalog
                                    ? money("price" in item ? item.price as number | null : Number(item.fee))
                                    : section === "orders"
                                      ? `₹${item.total}`
                                      : section === "appointments"
                                        ? String(item.patient)
                                        : prescription.profile.name ||
                                          "Customer"}
                                  {section === "prescriptions" && (
                                    <small>{prescription.profile.email}</small>
                                  )}
                                </td>
                                <td>
                                  <span
                                    className={`admin-badge ${item.archived || item.status === "Cancelled" ? "muted" : ""}`}
                                  >
                                    {catalog
                                      ? item.archived
                                        ? "Archived"
                                        : "Active"
                                      : String(item.status)}
                                  </span>
                                </td>
                                <td>
                                  <div className="admin-row-actions">
                                    {catalog ? (
                                      <button
                                        disabled={busy}
                                        onClick={() =>
                                          setEditing(catalogEditor(item, section === "products"))
                                        }
                                      >
                                        Edit details
                                      </button>
                                    ) : section === "orders" ? (
                                      <select
                                        aria-label={`Status for ${id}`}
                                        disabled={
                                          busy ||
                                          ["Cancelled", "Delivered"].includes(
                                            String(item.status),
                                          )
                                        }
                                        value={String(item.status)}
                                        onChange={(e) => {
                                          const status = e.target.value;
                                          if (
                                            window.confirm(
                                              `Change order status to ${status}?`,
                                            )
                                          )
                                            void perform(() =>
                                              request(
                                                `/orders/${id}`,
                                                account,
                                                { status },
                                                "PUT",
                                              ),
                                            );
                                        }}
                                      >
                                        {[
                                          "Demo placed",
                                          "Processing",
                                          "Shipped",
                                          "Delivered",
                                          "Cancelled",
                                        ].map((s) => (
                                          <option key={s}>{s}</option>
                                        ))}
                                      </select>
                                    ) : section === "appointments" ? (
                                      item.status !== "Cancelled" && (
                                        <>
                                          <button
                                            disabled={busy}
                                            onClick={() =>
                                              setEditing({
                                                id,
                                                patient: String(item.patient),
                                                date: String(item.date),
                                                time: String(item.time),
                                              })
                                            }
                                          >
                                            Reschedule
                                          </button>
                                          <button
                                            disabled={busy}
                                            onClick={() => {
                                              if (
                                                window.confirm(
                                                  "Cancel this appointment and release the slot?",
                                                )
                                              )
                                                void perform(() =>
                                                  request(
                                                    `/appointments/${id}`,
                                                    account,
                                                    { status: "Cancelled" },
                                                    "PUT",
                                                  ),
                                                );
                                            }}
                                          >
                                            Cancel appointment
                                          </button>
                                        </>
                                      )
                                    ) : (
                                      <>
                                        <a
                                          href={`/api/admin/prescriptions/${id}/file`}
                                        >
                                          Download
                                        </a>
                                        <button
                                          disabled={busy}
                                          onClick={() =>
                                            setEditing({
                                              id,
                                              status: prescription.status,
                                              notes: prescription.notes,
                                            })
                                          }
                                        >
                                          Review
                                        </button>
                                        <button
                                          className="admin-danger"
                                          disabled={busy}
                                          onClick={() => {
                                            if (
                                              window.confirm(
                                                "Permanently delete this prescription file?",
                                              )
                                            )
                                              void perform(
                                                () =>
                                                  request(
                                                    `/prescriptions/${id}`,
                                                    account,
                                                    undefined,
                                                    "DELETE",
                                                  ),
                                                "Prescription deleted.",
                                              );
                                          }}
                                        >
                                          Delete
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {!rows.length && (
                        <div className="admin-empty">
                          <Search size={25} />
                          <h3>
                            {section === "products" && !productsReady
                              ? productsLoading ? "Loading products…" : "Products not loaded"
                              : query
                              ? "No matching records"
                              : `No ${title.toLowerCase()} yet`}
                          </h3>
                          <p>
                            {section === "products" && !productsReady
                              ? "Use Search or Refresh to load a product page."
                              : query
                              ? "Try another name or reference."
                              : "New records will appear here."}
                          </p>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </section>
              <p className="admin-disclaimer">
                Orders and consultations remain demo services. Prescription
                review records administrative notes; it does not authorize
                dispensing.
              </p>
            </>
          )}
          {editing && (
            <div className="admin-overlay">
              <section
                className="admin-editor"
                role="dialog"
                aria-modal="true"
                aria-label={`Edit ${section}`}
              >
                <button
                  className="admin-editor-close"
                  disabled={busy}
                  onClick={() => setEditing(null)}
                  aria-label="Close editor"
                >
                  <X />
                </button>
                <span className="admin-kicker">
                  MANAGE {section.toUpperCase()}
                </span>
                <h2>{editing.id ? "Edit details" : "Create new record"}</h2>
                {section === "products" && Boolean(editing.imageId) && (
                  <div className="image-import-editor-photo">
                    {typeof editing.imageUrl === "string" && editing.imageUrl.startsWith("/api/product-images/") && <img src={editing.imageUrl} alt={String(editing.imageAlt || "Current uploaded product image")} />}
                    <p>Changing the medicine name, category, composition, brand, manufacturer or pack size clears its uploaded photo. Upload a matching photo after saving.</p>
                  </div>
                )}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    let payload;
                    try {
                      payload = catalogPayload(editing, section === "products");
                    } catch (cause) {
                      setError(cause instanceof Error ? cause.message : "Check the product details.");
                      return;
                    }
                    const path = `/${section}${editing.id ? `/${editing.id}` : ""}`;
                    if (
                      await perform(() =>
                        request(
                          path,
                          account,
                          payload,
                          editing.id ? "PUT" : "POST",
                        ),
                      )
                    )
                      setEditing(null);
                  }}
                >
                  <div className="admin-fields">
                    {Object.entries(editing)
                      .filter(([key]) => key !== "id" && !managedImageFields.includes(key) && !sourceFields.includes(key))
                      .map(([key, value]) => (
                        <label key={key}>
                          {key === "old"
                            ? "Original price (₹)"
                            : key === "orderable"
                              ? "Enable demo ordering"
                            : key === "archived"
                              ? "Archive (hide from storefront)"
                              : key === "composition"
                                ? "Composition / active ingredients (comma-separated)"
                                : key === "aliases"
                                  ? "Search aliases (comma-separated)"
                                  : key.charAt(0).toUpperCase() + key.slice(1)}
                          {typeof value === "boolean" ? (
                            <input
                              type="checkbox"
                              checked={value}
                              disabled={key === "orderable" && (editing.price === "" || editing.old === "")}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  [key]: e.target.checked,
                                })
                              }
                            />
                          ) : key === "status" ||
                            key === "color" ||
                            key === "type" ? (
                            <select
                              value={String(value)}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  [key]: e.target.value,
                                })
                              }
                            >
                              {(key === "status"
                                ? ["Pending", "Reviewed", "Needs clarification"]
                                : key === "color"
                                  ? ["orange", "blue", "green", "lime"]
                                  : [
                                      "Medicines",
                                      "Health & wellness",
                                      "Vitamins & supplements",
                                      "Diabetes care",
                                      "Skin & personal care",
                                      "Ayurveda & wellness",
                                      "Mother & baby",
                                      "Health devices",
                                    ]
                              ).map((v) => (
                                <option key={v}>{v}</option>
                              ))}
                            </select>
                          ) : ["notes", "about", "label", "description", ...listMetadataFields].includes(key) ? (
                            <textarea
                              required={key !== "notes" && key !== "description" && !listMetadataFields.includes(key)}
                              maxLength={key === "notes" ? 2000 : listMetadataFields.includes(key) ? 5000 : 1000}
                              placeholder={key === "composition" ? "Use verified ingredient names and strengths" : key === "aliases" ? "Alternative spellings or common product names" : undefined}
                              value={String(value)}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  [key]: e.target.value,
                                })
                              }
                            />
                          ) : (
                            <input
                              required={!metadataFields.includes(key) && !((key === "price" || key === "old") && Boolean(editing.source))}
                              maxLength={key === "brand" ? 120 : key === "manufacturer" ? 160 : 1000}
                              type={
                                typeof value === "number" || key === "price" || key === "old" ? "number" : "text"
                              }
                              min={0}
                              step={key === "price" || key === "old" ? "0.01" : 1}
                              value={String(value)}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  [key]:
                                    typeof value === "number" || key === "price" || key === "old"
                                      ? (e.target.value === "" ? "" : Number(e.target.value))
                                      : e.target.value,
                                })
                              }
                            />
                          )}
                        </label>
                      ))}
                  </div>
                  {error && (
                    <p role="alert" className="admin-alert">
                      {error}
                    </p>
                  )}
                  <div className="admin-editor-footer">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setEditing(null)}
                    >
                      Cancel
                    </button>
                    <button className="admin-primary" disabled={busy}>
                      {busy ? "Saving…" : "Save changes"}
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
