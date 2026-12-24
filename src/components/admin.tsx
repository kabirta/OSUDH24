import { DeliveryAreas } from "./delivery-areas";
import { useEffect, useState } from "react";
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
type Data = {
  deliveryAreas: DeliveryArea[];
  products: Catalog[];
  doctors: Catalog[];
  orders: Order[];
  appointments: Appointment[];
  prescriptions: Review[];
};
type Section = keyof Data;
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
async function request<T>(
  path: string,
  account: string,
  body?: unknown,
  method = "GET",
): Promise<T> {
  const response = await fetch(`/api/admin${path}`, {
    method,
    credentials: "same-origin",
    headers: {
      "X-Account-Id": account,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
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
  const [data, setData] = useState<Data | null>(null),
    [section, setSection] = useState<Section>("products"),
    [query, setQuery] = useState("");
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Record<
    string,
    string | number | boolean
  > | null>(null);
  const editorOpen = Boolean(editing);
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
    setData(await request<Data>("", account));
  }
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    if (account)
      request<Data>("", account)
        .then((value) => {
          if (active) setData(value);
        })
        .catch((cause) => {
          if (active) setError(cause.message);
        });
    return () => {
      active = false;
    };
  }, [account]);
  async function perform(
    action: () => Promise<unknown>,
    message = "Changes saved.",
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(message);
      return true;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to save changes.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  const title = sections.find((item) => item.id === section)!.label;
  const rows =
    data?.[section].filter((row) =>
      JSON.stringify(row).toLowerCase().includes(query.toLowerCase()),
    ) || [];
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
                setQuery("");
                setEditing(null);
              }}
            >
              <item.icon size={19} />
              {item.label}
              <span>{data?.[item.id].length ?? "—"}</span>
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
                disabled={busy}
                onClick={() => void perform(refresh, "Data refreshed.")}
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
              <button onClick={() => void perform(refresh)}>Retry</button>
            </div>
          ) : (
            <>
              <div className="admin-stats">
                {sections.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      setSection(item.id);
                      setQuery("");
                    }}
                  >
                    <item.icon size={20} />
                    <strong>{data[item.id].length}</strong>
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
                          {rows.length} records · Changes are saved to your
                          database
                        </p>
                      </div>
                      <label className="admin-search">
                        <Search size={17} />
                        <input
                          aria-label={`Search ${title}`}
                          placeholder={`Search ${title.toLowerCase()}…`}
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      </label>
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
                                  {section === "prescriptions" &&
                                    prescription.notes && (
                                      <small>{prescription.notes}</small>
                                    )}
                                </td>
                                <td>
                                  {catalog
                                    ? `₹${item.price ?? item.fee}`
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
                                          setEditing({
                                            archived: false,
                                            ...item,
                                          } as Record<
                                            string,
                                            string | number | boolean
                                          >)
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
                            {query
                              ? "No matching records"
                              : `No ${title.toLowerCase()} yet`}
                          </h3>
                          <p>
                            {query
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
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const path = `/${section}${editing.id ? `/${editing.id}` : ""}`;
                    if (
                      await perform(() =>
                        request(
                          path,
                          account,
                          editing,
                          editing.id ? "PUT" : "POST",
                        ),
                      )
                    )
                      setEditing(null);
                  }}
                >
                  <div className="admin-fields">
                    {Object.entries(editing)
                      .filter(([key]) => key !== "id")
                      .map(([key, value]) => (
                        <label key={key}>
                          {key === "old"
                            ? "Original price (₹)"
                            : key === "archived"
                              ? "Archive (hide from storefront)"
                              : key.charAt(0).toUpperCase() + key.slice(1)}
                          {typeof value === "boolean" ? (
                            <input
                              type="checkbox"
                              checked={value}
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
                          ) : ["notes", "about", "label"].includes(key) ? (
                            <textarea
                              required={key !== "notes"}
                              maxLength={key === "notes" ? 2000 : 1000}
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
                              required
                              maxLength={1000}
                              type={
                                typeof value === "number" ? "number" : "text"
                              }
                              min={0}
                              step={1}
                              value={String(value)}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  [key]:
                                    typeof value === "number"
                                      ? Number(e.target.value)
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
