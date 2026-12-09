import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { StoreSync } from "@/components/StoreSync";
import { useAuth } from "@/_core/hooks/useAuth";
import { brand, brandUpper, storeHost } from "@/brand";
import { ago, currentLanguage, formatToday, initLanguage, isRtl, t, useLanguage } from "@/lib/i18n";
import {
  ArrowDownRight,
  CalendarDays,
  ArrowUpRight,
  Boxes,
  Check,
  ChevronDown,
  CircleAlert,
  ClipboardList,
  CreditCard,
  FileText,
  LayoutDashboard,
  Menu,
  PackageCheck,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Settings2,
  ShoppingBag,
  Truck,
  Users,
  X,
  Languages,
  LogOut,
  Database,
  Download,
  FileSpreadsheet,
  History,
  ShieldCheck,
  MessageSquare,
  Send,
} from "lucide-react";

type ModuleKey = "overview" | "messages" | "orders" | "inventory" | "procurement" | "customers" | "returns" | "courier" | "expenses" | "accounting" | "backups" | "batches" | "report";
type Order = { id: string; customer: string; product: string; amount: number; status: string; payment: string; created: string; source?: string; imageUrl?: string | null; items?: Array<{ id: string; title: string; variantTitle: string | null; quantity: number; imageUrl: string | null }>; area?: string | null; orderDate?: string | null; closingDate?: string | null; batchNo?: string | null; batchPickup?: string | null; shipping?: number | null; collected?: number | null; returned?: string | null; refundAmount?: number | null; phone?: string | null };
type Expense = { id: string; category: string; description: string; amount: number; status: string; date: string };
type CatalogItem = { id: string; title: string; variantTitle: string | null; sku: string | null; price: number; available: boolean; handle: string };

const navItems: { key: ModuleKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "messages", label: "Messages", icon: MessageSquare },
  { key: "orders", label: "Orders", icon: ClipboardList },
  { key: "inventory", label: "Inventory", icon: Boxes },
  { key: "procurement", label: "Procurement", icon: ShoppingBag },
  { key: "customers", label: "Customers", icon: Users },
  { key: "returns", label: "Returns", icon: PackageCheck },
  { key: "batches", label: "Batches", icon: PackageCheck },
  { key: "courier", label: "Courier", icon: Truck },
  { key: "expenses", label: "Expenses", icon: ReceiptText },
  { key: "accounting", label: "Accounting", icon: CreditCard },
  { key: "report", label: "Owner report", icon: FileText },
  { key: "backups", label: "Backups", icon: Database },
];


const formatNumber = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
const formatMoney = (value: number) => value === 0 ? "—" : `${brand.currency} ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value)}`;
const statusClass = (status: string) => status.toLowerCase().replaceAll(" ", "-");
const today = () => new Date().toLocaleDateString("en-GB", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
const priceRange = (items: CatalogItem[]) => {
  if (!items.length) return "—";
  const prices = items.map((item) => item.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? formatMoney(min) : `${formatMoney(min)} – ${formatMoney(max)}`;
};

function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "positive" | "warning" | "danger" | "pending" }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

function EmptyState({ title, body, action }: { title: string; body: string; action?: string }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><FileText size={18} /></div>
      <div><strong>{title}</strong><p>{body}</p></div>
      {action && <button className="button button-quiet">{action}<ArrowUpRight size={14} /></button>}
    </div>
  );
}

// Status values arrive from the store in Arabic with the Shopify word in
// brackets. One language per label: show the Arabic, keep the stored value.
const statusLabel = (status: string) => (status || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
const isOpenStatus = (status: string) => ["ما اتشحنش", "اتشحن جزئي"].includes(statusLabel(status));
/** The status words are interface labels: Arabic is the source, English mode reads them in English. */
const STATUS_EN: Record<string, string> = { "ما اتشحنش": "Not shipped", "اتشحن": "Shipped", "اتشحن جزئي": "Partly shipped", "ملغي": "Cancelled", "مرتجع": "Returned" };
const statusText = (status: string) => {
  const raw = statusLabel(status);
  return currentLanguage() === "en" ? (STATUS_EN[raw] ?? raw) : raw;
};
/** dd/mm/yyyy in both languages, because that is the format his workbook uses. */
const shortDate = (value?: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10).split("-").reverse().join("/");
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
};
const timeAgo = (iso: string | Date | null | undefined) => {
  if (!iso) return t("never");
  const date = new Date(iso);
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return ago(minutes);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return ago(hours * 60);
  return date.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

function MetricCard({ label, value, detail, tone = "default", icon: Icon, onClick }: { label: string; value: string; detail: string; tone?: string; icon: typeof Boxes; onClick?: () => void }) {
  const body = <>
    <div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={16} /></span></div>
    <strong>{value}</strong>
    <div className="metric-detail">{detail}</div>
    {onClick ? <span className="metric-go" aria-hidden="true">›</span> : null}
  </>;
  if (onClick) return <button type="button" className={`metric-card metric-${tone} metric-tappable`} onClick={onClick}>{body}</button>;
  return <article className={`metric-card metric-${tone}`}>{body}</article>;
}

// One connection record for every surface: the drawer, the Overview tiles, the
// Data health card, the products footnote, the sidebar and the top bar all read
// this, so no screen can describe a store state the database does not have.
function useStoreConnection() {
  const status = trpc.shopify.status.useQuery();
  const rows = status.data?.rows ?? [];
  const identity = rows.find((row) => row.key === "shopify.identity");
  const lastFull = rows.find((row) => row.key === "shopify");
  const lastHook = rows.find((row) => row.key === "shopify.webhook");
  const variantCount = status.data?.productCount ?? 0;
  const orderCount = status.data?.orderCount ?? 0;
  const stocked = status.data?.stocked ?? 0;
  const connected = Boolean(identity?.lastStatus === "ok" && variantCount > 0);
  const host = identity?.note?.split("\u00b7")[0]?.trim() || storeHost || "";
  return {
    connected,
    host,
    variantCount,
    orderCount,
    stocked,
    lastSyncAt: lastFull?.lastRunAt ?? null,
    lastSyncStatus: lastFull?.lastStatus ?? null,
    lastWebhookAt: lastHook?.lastRunAt ?? null,
    lastSyncLabel: lastFull?.lastRunAt ? timeAgo(lastFull.lastRunAt) : "never",
    behind: connected && Boolean(lastFull?.lastRunAt) ? (Date.now() - new Date(lastFull!.lastRunAt as unknown as string).getTime()) > 90 * 60000 : false,
    ordersLine: connected ? `${orderCount} ${t("orders synced from the store")}` : t("No store connection recorded yet"),
    stockLine: connected ? (stocked ? `${t("Stock synced for")} ${stocked} ${t("variants")}` : t("Connected, no stock pulled yet")) : t("Stock not synced"),
  };
}

function Overview({ catalog, orders, expenses, onSync, onOpenConnection, onViewAll, syncing, onTile }: { catalog: CatalogItem[]; orders: Order[]; expenses: Expense[]; onSync: () => void; onOpenConnection: () => void; onViewAll: () => void; syncing: boolean; onTile: (key: "catalog" | "open" | "soldout" | "expenses") => void }) {
  const products = useMemo(() => {
    const grouped = new Map<string, CatalogItem[]>();
    for (const item of catalog) {
      const list = grouped.get(item.handle) ?? [];
      list.push(item);
      grouped.set(item.handle, list);
    }
    return Array.from(grouped.entries()).map(([handle, items]) => ({ handle, title: items[0].title, items }));
  }, [catalog]);
  const orderValue = orders.reduce((sum, order) => sum + order.amount, 0);
  const expenseValue = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const soldOut = catalog.filter((item) => !item.available).length;
  const workingOrders = orders.filter((order) => (order.orderDate ?? "").slice(0, 10) >= "2026-11-01");
  const openOrders = workingOrders.filter((order) => isOpenStatus(order.status));
  const openValue = openOrders.reduce((sum, order) => sum + order.amount, 0);
  const conn = useStoreConnection();
  return <>
    <section className="hero-row">
      <div>
        <div className="eyebrow">{formatToday()} · {brand.name} {t("HQ")}</div>
        <h1>{t("Today’s operating picture")}<span className="olive-dot">.</span></h1>
        <p className="lede">{t("A single view across the catalog, orders, fulfillment, and the ledger.")}</p>
      </div>
      <div className="hero-actions">
        <button className="button button-secondary" onClick={onSync} disabled={syncing}><RefreshCw size={15} /> {syncing ? t("Syncing store") : t("Sync store")}</button>
        
      </div>
    </section>

    <section className="metric-grid">
      <MetricCard label={t("Catalog products")} value={formatNumber(products.length)} detail={`${catalog.length} ${t("variants")} · ${conn.connected ? conn.host : t("store not connected")}`} tone="green" icon={Boxes} onClick={() => onTile("catalog")} />
      <MetricCard label={t("Open orders")} value={formatNumber(openOrders.length)} detail={openOrders.length ? formatMoney(openValue) : t("Nothing waiting to ship")} icon={ClipboardList} onClick={() => onTile("open")} />
      <MetricCard label={t("Sold out variants")} value={formatNumber(soldOut)} detail={soldOut ? t("Store shows them unavailable") : t("Everything the store lists is available")} tone={soldOut ? "rust" : "green"} icon={CircleAlert} onClick={() => onTile("soldout")} />
      <MetricCard label={t("Recorded expenses")} value={expenses.length ? formatMoney(expenseValue) : "—"} detail={expenses.length ? `${expenses.length} ${t("entries")}` : t("Nothing recorded yet")} icon={ReceiptText} onClick={() => onTile("expenses")} />
    </section>

    <section className="dashboard-grid">
      <article className="panel chart-panel">
        <div className="panel-heading"><div><div className="eyebrow">{t("Catalog")}</div><h2>{t("Products and prices")}</h2></div><Pill tone="pending">{t("Live from the store")}</Pill></div>
        {products.length ? <div className="mini-list">{products.slice(0, 7).map((product) => <div className="mini-row" key={product.handle}><div><strong>{product.title}</strong><small>{product.items.length} {t("variants")}</small></div><span className="number">{priceRange(product.items)}</span></div>)}</div> : <EmptyState title={t("No catalog rows yet")} body={t("Press Sync store to pull the product list, variants, and prices from the shop.")} />}
        <div className="panel-footnote"><span className="legend-dot moss" /> {conn.connected ? `${t("Pulled from")} ${conn.host} · ${conn.stockLine.toLowerCase()}` : t("No store connection recorded yet")}</div>
      </article>

      <article className="panel sync-panel">
        <div className="panel-heading"><div><div className="eyebrow">{t("Connections")}</div><h2>{t("Data health")}</h2></div><Settings2 size={18} className="muted" /></div>
        <div className="sync-list">
          <div className="sync-row"><span className="source-mark shopify-mark">S</span><div><strong>{t("Shopify catalog")}</strong><small>{conn.connected ? `Admin API · ${conn.variantCount} ${t("with prices and stock")}` : t("Admin API · nothing pulled yet")}</small></div><Pill tone={conn.connected ? "positive" : "pending"}>{conn.connected ? t("Synced") : t("Not synced")}</Pill></div>
          <div className="sync-row"><span className="source-mark tracker-mark">O</span><div><strong>{t("Shopify orders")}</strong><small>{conn.connected ? `Admin API plus live webhooks · ${conn.lastWebhookAt ? t("receiving updates") : t("waiting for the first webhook")}` : t("Admin API · no successful read yet")}</small></div><Pill tone={conn.connected ? "positive" : "pending"}>{conn.connected ? `${conn.orderCount} ${t("orders")}` : t("Not synced")}</Pill></div>
          <div className="sync-row"><span className="source-mark courier-mark">F</span><div><strong>{t("Courier")}</strong><small>{t("Recorded by the team, never overwritten by a sync")}</small></div><Pill tone="neutral">{t("Team entry")}</Pill></div>
          <div className="sync-row"><span className="source-mark shopify-mark">↻</span><div><strong>{t("Mirror freshness")}</strong><small>{conn.connected ? `${t("Full sync every 30 minutes")} · ${t("last")} ${conn.lastSyncLabel}` : t("No sync has run yet")}</small></div><Pill tone={!conn.connected ? "pending" : conn.behind ? "warning" : "positive"}>{!conn.connected ? t("Not syncing") : conn.behind ? t("Behind") : t("Live")}</Pill></div>
          <p className="panel-footnote">{t("Store data here is a read-only copy. Products, prices, stock and orders are changed in Shopify and arrive within seconds, with a full sync every 30 minutes as the safety net.")}</p>
        </div>
        <button className="button button-quiet full-width" onClick={onOpenConnection}>{t("View connection details")}<ArrowUpRight size={14} /></button>
      </article>
    </section>

    <section className="dashboard-grid lower-grid">
      <article className="panel">
        <div className="panel-heading"><div><div className="eyebrow">{t("Exceptions")}</div><h2>{t("Needs attention")}</h2></div><Pill>{soldOut} {t("variants")}</Pill></div>
        {soldOut ? <div className="mini-list">{catalog.filter((item) => !item.available).slice(0, 5).map((item) => <div className="mini-row" key={item.id}><div><strong>{item.title}</strong><small>{item.variantTitle ?? t("Single variant")}</small></div><span className="number rust-text">{t("Sold out")}</span></div>)}</div> : <EmptyState title={t("No catalog exceptions")} body={t("Every variant the store lists is available.")} />}
      </article>
      <article className="panel">
        <div className="panel-heading"><div><div className="eyebrow">{t("Recent activity")}</div><h2>{t("Latest entries")}</h2></div><button className="text-button" onClick={onViewAll}>{t("View all")}<ArrowUpRight size={14} /></button></div>
        {orders.length || expenses.length ? <div className="mini-list">{[...orders.map((order) => ({ label: order.id, detail: order.customer, amount: order.amount })), ...expenses.map((expense) => ({ label: expense.id, detail: expense.description, amount: expense.amount }))].slice(0, 5).map((entry) => <div className="mini-row" key={entry.label}><div><strong>{entry.label}</strong><small>{entry.detail}</small></div><span className="number">{formatMoney(entry.amount)}</span></div>)}</div> : <EmptyState title={t("Activity will appear here")} body={t("Add an order or expense to start building the operational timeline.")} />}
      </article>
    </section>
  </>;
}

function Inventory({ catalog, onSync, syncing, focus, initialFilter }: { catalog: CatalogItem[]; onSync: () => void; syncing: boolean; focus?: { type: string; id: string; label?: string } | null; initialFilter?: "all" | "sold-out" | "in-stock" }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "sold-out" | "in-stock">(initialFilter ?? "all");
  useEffect(() => { if (initialFilter) setFilter(initialFilter); }, [initialFilter]);
  useEffect(() => {
    if (focus?.type === "product") setQuery(focus.label ?? "");
  }, [focus]);
  const filtered = catalog.filter((item) => {
    const matches = `${item.sku ?? ""} ${item.title} ${item.variantTitle ?? ""}`.toLowerCase().includes(query.toLowerCase());
    return matches && (filter === "all" || (filter === "sold-out" ? !item.available : item.available));
  });
  const products = new Set(catalog.map((item) => item.handle)).size;
  const conn = useStoreConnection();
  return <>
    <section className="page-heading"><div><div className="eyebrow">{t("Catalog & stock")}</div><h1>{t("Inventory")}</h1><p>{catalog.length ? `${catalog.length} ${t("variant rows from")} ${conn.connected ? conn.host : t("the store")}. ${conn.stockLine}.` : t("No catalog rows yet. Sync the store to load products, variants, and prices.")}</p></div><button className="button button-secondary" onClick={onSync} disabled={syncing}><RefreshCw size={15} /> {syncing ? t("Syncing store") : t("Sync catalog")}</button></section>
    <section className="metric-grid compact"><MetricCard label={t("Products")} value={formatNumber(products)} detail={t("Active in the store")} icon={Boxes} /><MetricCard label={t("Variants")} value={formatNumber(catalog.length)} detail={t("Sizes and colors as listed")} tone="green" icon={PackageCheck} /><MetricCard label={t("Sold out")} value={formatNumber(catalog.filter((item) => !item.available).length)} detail={t("Store marks them unavailable")} tone="rust" icon={CircleAlert} /></section>
    <article className="panel table-panel">
      <div className="table-toolbar"><div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Search SKU, product, or variant")} /></div><div className="toolbar-actions"><button className={`filter-button ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>{t("All variants")}</button><button className={`filter-button ${filter === "sold-out" ? "active" : ""}`} onClick={() => setFilter("sold-out")}>{t("Sold out")}</button><button className={`filter-button ${filter === "in-stock" ? "active" : ""}`} onClick={() => setFilter("in-stock")}>{t("In stock")}</button></div></div>
      {filtered.length ? <><div className="table-scroll only-desktop"><table><thead><tr><th>{t("SKU")}</th><th>{t("Product")}</th><th>{t("Variant")}</th><th>{t("Type")}</th><th className="align-right">{t("Price")}</th><th>{t("Status")}</th></tr></thead><tbody>{filtered.map((item) => <tr key={item.id}><td><strong className="mono">{item.sku || "—"}</strong></td><td>{item.title}</td><td>{item.variantTitle ?? t("Single variant")}</td><td className="muted">{item.handle}</td><td className="align-right number">{formatMoney(item.price)}</td><td>{item.available ? <Pill tone="positive">{t("Available")}</Pill> : <Pill tone="danger">{t("Sold out")}</Pill>}</td></tr>)}</tbody></table></div><div className="card-list only-phone">{filtered.map((item) => <div className="data-card" key={item.id}><div className="data-card-head"><strong>{item.title}</strong><span>{formatMoney(item.price)}</span></div><div className="data-card-row"><span>{t("Variant")}</span><b>{item.variantTitle ?? t("Single variant")}</b></div><div className="data-card-row"><span>{t("SKU")}</span><b className="mono">{item.sku || "—"}</b></div><div className="data-card-row"><span>{t("Status")}</span><b>{item.available ? t("In stock") : t("Sold out")}</b></div></div>)}</div></> : <EmptyState title={catalog.length ? t("No variants match") : t("Catalog is empty")} body={catalog.length ? t("Clear the search or the sold-out filter.") : t("Press Sync catalog to pull the product list from the store.")} />}
      <div className="table-footer">{t("Showing")} {filtered.length} {t("of")} {catalog.length} {t("variants")} <span>Source: {conn.connected ? conn.host : t("not connected")}</span></div>
    </article>
  </>;
}

function Messages() {
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [intent, setIntent] = useState<{ intent: string; items: string[]; needsHuman: boolean; why: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const draft = trpc.ai.draft.useMutation();
  const read = trpc.ai.read.useMutation();

  const run = async () => {
    if (!message.trim() || busy) return;
    setBusy(true); setError(""); setReply(""); setIntent(null); setCopied(false);
    try {
      const [drafted, parsed] = await Promise.all([
        draft.mutateAsync({ message: message.trim() }),
        read.mutateAsync({ message: message.trim() }),
      ]);
      setReply(drafted.reply);
      setIntent(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not reach the assistant."));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(reply); setCopied(true); } catch { setCopied(false); }
  };

  return <>
    <section className="page-heading"><div><div className="eyebrow">{t("Customer messages")}</div><h1>{t("Messages")}</h1><p>{t("Paste a customer message from WhatsApp. The assistant reads what they want and writes the reply in the shop's voice.")}</p></div></section>
    <div className="dashboard-grid">
      <article className="panel">
        <div className="panel-heading"><div><div className="eyebrow">{t("Incoming")}</div><h2>{t("Customer message")}</h2></div></div>
        <textarea className="select-control" style={{ width: "100%", minHeight: 140, fontFamily: "inherit", padding: 12 }} value={message} onChange={(event) => setMessage(event.target.value)} placeholder={t("e.g. sherry pyjama, size L, is it in stock?")} />
        <div className="modal-actions" style={{ marginTop: 12 }}>
          <button className="button button-primary" onClick={() => void run()} disabled={busy || !message.trim()}><Send size={15} /> {busy ? t("Reading...") : t("Read and draft reply")}</button>
        </div>
        {error && <div className="form-error" style={{ marginTop: 12 }}>{error}</div>}
      </article>
      <article className="panel">
        <div className="panel-heading"><div><div className="eyebrow">{t("Assistant")}</div><h2>{t("Suggested reply")}</h2></div>{reply && <Pill tone="positive">{t("Ready")}</Pill>}</div>
        {intent && <div className="mini-list"><div className="mini-row"><div><strong>{intent.intent}</strong><small>{intent.items.length ? intent.items.join(", ") : t("no product named")}</small></div><span className="number">{intent.needsHuman ? t("needs you") : t("auto")}</span></div></div>}
        {reply ? <><div className="callout"><Check size={17} /><div><strong>{t("Reply draft")}</strong><p style={{ whiteSpace: "pre-wrap" }}>{reply}</p></div></div><button className="button button-secondary full-width" onClick={() => void copy()}><ClipboardList size={15} /> {copied ? t("Copied") : t("Copy reply")}</button></> : <EmptyState title={t("No draft yet")} body={t("Paste a message and press Read and draft reply. Nothing is sent automatically.")} />}
        {intent?.why && <div className="panel-footnote">{intent.why}</div>}
      </article>
    </div>
  </>;
}

/** dd/mm/yyyy in and out; the ISO form is what the state keeps. */
const toDmy = (iso?: string | null) => {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : "";
};
const fromDmy = (text: string) => {
  const parts = text.split("/");
  if (parts.length !== 3) return "";
  const [d, m, y] = parts.map((part) => parseInt(part, 10));
  if (!d || !m || !y || y < 2000) return "";
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCDate() !== d || date.getUTCMonth() !== m - 1) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/**
 * A date field that always reads dd/mm/yyyy, whatever the browser's own locale
 * is, with a small calendar beside it. The native date input is not used: it
 * shows its own mm/dd/yyyy placeholder and disagrees with the range line.
 */
function DateField({ value, onChange, label }: { value: string; onChange: (next: string) => void; label: string }) {
  const [text, setText] = useState(toDmy(value));
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => (value ? new Date(`${value}T00:00:00`) : new Date()));
  useEffect(() => {
    setText(toDmy(value));
    if (value) setMonth(new Date(`${value}T00:00:00`));
  }, [value]);
  const locale = currentLanguage() === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const firstWeekday = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
  const cells: Array<number | null> = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, index) => index + 1)];
  const pick = (day: number) => {
    const iso = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    onChange(iso);
    setText(toDmy(iso));
    setOpen(false);
  };
  return (
    <span style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 4 }}>
      <input
        className="select-control"
        inputMode="numeric"
        value={text}
        placeholder="dd/mm/yyyy"
        aria-label={label}
        style={{ width: 116, direction: "ltr", textAlign: "center" }}
        onChange={(event) => {
          const next = event.target.value.replace(/[^\d/]/g, "").slice(0, 10);
          setText(next);
          const iso = fromDmy(next);
          if (iso) onChange(iso);
          if (!next) onChange("");
        }}
        onBlur={() => setText(toDmy(value))}
      />
      <button type="button" className="icon-button" aria-label={label} onClick={() => setOpen((current) => !current)} style={{ width: 30, height: 30 }}>
        <CalendarDays size={15} />
      </button>
      {open ? (
        <div style={{ position: "absolute", top: 34, insetInlineStart: 0, zIndex: 40, background: "#fff", border: "1px solid #d9d5cc", borderRadius: 10, boxShadow: "0 12px 28px rgba(0,0,0,.14)", padding: 10, width: 232 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
            <button type="button" className="icon-button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} style={{ width: 26, height: 26 }}>‹</button>
            <strong style={{ fontSize: 12 }}>{month.toLocaleDateString(locale, { month: "long", year: "numeric" })}</strong>
            <button type="button" className="icon-button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} style={{ width: 26, height: 26 }}>›</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2 }}>
            {Array.from({ length: 7 }, (_, index) => new Date(2024, 0, 7 + index).toLocaleDateString(locale, { weekday: "narrow" })).map((name, index) => (
              <span key={index} style={{ fontSize: 10, textAlign: "center", color: "#8a8578" }}>{name}</span>
            ))}
            {cells.map((day, index) => (
              <button
                key={index}
                type="button"
                disabled={!day}
                onClick={() => day && pick(day)}
                style={{
                  fontSize: 11,
                  height: 26,
                  borderRadius: 6,
                  border: "none",
                  background: day && toDmy(value) === toDmy(`${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`) ? "#4b5d3a" : "transparent",
                  color: day && toDmy(value) === toDmy(`${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`) ? "#fff" : "#2b2b26",
                  cursor: day ? "pointer" : "default",
                }}
              >
                {day ?? ""}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </span>
  );
}

function Orders({ orders, focus, initialStatus }: { orders: Order[]; focus?: { type: string; id: string } | null; initialStatus?: string }) {
  const [status, setStatus] = useState(initialStatus ?? "All statuses");
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("2026-11-01");
  const [to, setTo] = useState("");
  const [openOrder, setOpenOrder] = useState<Order | null>(null);
  useEffect(() => {
    if (initialStatus) setStatus(initialStatus);
  }, [initialStatus]);
  useEffect(() => {
    if (!focus) return;
    if (focus.type === "order") {
      const match = orders.find((order) => order.id === focus.id);
      if (match) setOpenOrder(match);
    }
    if (focus.type === "customer") setQuery(focus.id);
  }, [focus, orders]);
  const dateOf = (order: Order) => (order.orderDate ?? "").slice(0, 10);
  const inRange = (order: Order) => {
    const date = dateOf(order);
    if (!date) return !from && !to;
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  };
  const matchesStatus = (order: Order) => status === "All statuses" || (status === "open" ? isOpenStatus(order.status) : statusLabel(order.status) === status);
  const filtered = orders.filter((order) => inRange(order) && matchesStatus(order) && `${order.id} ${order.customer} ${order.product}`.toLowerCase().includes(query.toLowerCase()));
  const total = filtered.reduce((sum, order) => sum + Number(order.amount || 0), 0);
  const tone = (value: string) => (value === "Delivered" ? "positive" : value.includes("مرتجع") || value.includes("ملغي") ? "danger" : "warning");
  return <>
    <section className="page-heading"><div><div className="eyebrow">{t("Sales operations")}</div><h1>{t("Orders")}</h1><p>{t("Every order moves from confirmation to dispatch, delivery, or return.")}</p></div></section>
    <article className="panel table-panel">
      <p className="panel-footnote">{t("Read-only copy of the store. An order is changed in Shopify and lands here within seconds.")}</p>
      <div className="table-toolbar">
        <div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Search orders or customers")} /></div>
        <div className="toolbar-actions" style={{ display: "grid", gap: 8, alignContent: "start" }}>
          <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "nowrap" }}>
            <DateField value={from} onChange={setFrom} label={t("From date")} />
            <DateField value={to} onChange={setTo} label={t("To date")} />
          </span>
          <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "nowrap" }}>
          {(from !== "2026-11-01" || to) ? <button className="filter-button" onClick={() => { setFrom("2026-11-01"); setTo(""); }}>{t("Reset range")}</button> : null}
          <select className="select-control" value={status} onChange={(e) => setStatus(e.target.value)}>{(['All statuses', 'open', ...Array.from(new Set(orders.map((order) => statusLabel(order.status))))] as string[]).map((option) => <option key={option} value={option}>{option === 'All statuses' ? t("All statuses") : option === 'open' ? t("Open (not shipped)") : statusText(option)}</option>)}</select>
          </span>
        </div>
      </div>
      <div className="table-footer"><span>{formatNumber(filtered.length)} {t("orders · items total")} {formatMoney(total)}</span><span>{from || to ? `${t("Range:")} ${from ? from.split("-").reverse().join("/") : t("the beginning")} ${t("to")} ${to ? to.split("-").reverse().join("/") : t("today (open end)")}` : t("Range: all dates")}</span></div>
      {filtered.length ? <>
        <div className="table-scroll only-desktop"><table><thead><tr><th>{t("Order")}</th><th>{t("Customer")}</th><th>{t("Product")}</th><th>{t("Created")}</th><th>{t("Payment")}</th><th>{t("Amount")}</th><th>{t("Collected")}</th><th>{t("Batch")}</th><th>{t("Status")}</th></tr></thead><tbody>{filtered.map((order) => <tr key={order.id} onClick={() => setOpenOrder(order)} style={{ cursor: "pointer" }}><td><strong>{order.id}</strong>{order.imageUrl ? <img src={order.imageUrl} alt="" width={28} height={28} style={{ marginInlineStart: 8, borderRadius: 4, objectFit: "cover", verticalAlign: "middle" }} /> : null}</td><td>{order.customer}</td><td>{order.product}</td><td>{shortDate(order.orderDate ?? order.created)}</td><td>{order.payment}</td><td className="number">{formatMoney(order.amount)}</td><td className="number">{order.collected === null || order.collected === undefined ? "—" : formatMoney(order.collected)}</td><td>{order.batchNo ?? "—"}</td><td><Pill tone={tone(order.status)}>{statusText(order.status)}</Pill></td></tr>)}</tbody></table></div>
        <div className="order-cards only-phone">{filtered.map((order) => <button className="order-card" key={order.id} onClick={() => setOpenOrder(order)}>{order.imageUrl ? <img className="order-card-image" src={order.imageUrl} alt="" loading="lazy" /> : <span className="order-card-image order-card-empty" />}<span className="order-card-body"><strong className="order-card-name">{order.customer}</strong><span className="order-card-meta">#{order.id} · {shortDate(order.orderDate ?? order.created)}</span><span className="order-card-product">{order.product ?? "—"}</span><span className="order-card-foot"><b>{order.amount ? formatMoney(order.amount) : "—"}</b><Pill tone={tone(order.status)}>{statusText(order.status)}</Pill></span></span></button>)}</div>
      </> : <EmptyState title={t("No orders in this range")} body={t("Widen the dates, clear the search, or let the store sync bring the latest orders in.")} action={t("Add first order")} />}
    </article>
    <StoreSync compact />
    {openOrder && <div className="sheet-backdrop" onClick={() => setOpenOrder(null)}><div className="sheet-card" onClick={(event) => event.stopPropagation()}>
      <div className="sheet-head"><div><div className="eyebrow">{t("Order")}</div><h2>#{openOrder.id}</h2></div><button className="icon-button" onClick={() => setOpenOrder(null)} aria-label={t("Close")}><X size={18} /></button></div>
      {openOrder.imageUrl ? <img src={openOrder.imageUrl} alt="" className="sheet-image" /> : null}
      <table className="sheet-table"><tbody>
        <tr><th>{t("Customer")}</th><td>{openOrder.customer}</td></tr>
        <tr><th>{t("Phone")}</th><td>{openOrder.phone ?? "—"}</td></tr>
        <tr><th>{t("Product")}</th><td>{openOrder.product}</td></tr>
        <tr><th>{t("Order date")}</th><td>{openOrder.orderDate ?? openOrder.created}</td></tr>
        <tr><th>{t("Amount")}</th><td>{formatMoney(openOrder.amount)}</td></tr>
        <tr><th>{t("Shipping")}</th><td>{openOrder.shipping === null || openOrder.shipping === undefined ? "—" : formatMoney(openOrder.shipping)}</td></tr>
        <tr><th>{t("Collected")}</th><td>{openOrder.collected === null || openOrder.collected === undefined ? "—" : formatMoney(openOrder.collected)}</td></tr>
        <tr><th>{t("Closing date")}</th><td>{openOrder.closingDate ?? "—"}</td></tr>
        <tr><th>{t("Batch")}</th><td>{openOrder.batchNo ?? "—"}</td></tr>
        <tr><th>{t("Area")}</th><td>{openOrder.area ?? "—"}</td></tr>
        <tr><th>{t("Status")}</th><td><Pill tone={tone(openOrder.status)}>{statusText(openOrder.status)}</Pill></td></tr>
        <tr><th>{t("Source")}</th><td>{openOrder.source ?? "manual"}</td></tr>
      </tbody></table>
      {openOrder.items && openOrder.items.length ? <div className="sheet-items">{openOrder.items.map((item) => <div className="sheet-item" key={item.id}>{item.imageUrl ? <img src={item.imageUrl} alt="" /> : <span className="order-card-empty" />}<span>{item.title}{item.variantTitle ? ` · ${item.variantTitle}` : ""} × {item.quantity}</span></div>)}</div> : null}
    </div></div>}
  </>;
}

function OwnerReportPage() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const report = trpc.report.owner.useQuery({ month });
  const data = report.data;
  const money = (value: number) => `${data?.currency ?? brand.currency} ${formatNumber(value)}`;
  const checks = data?.checks ?? [];
  return <>
    <section className="page-heading">
      <div>
        <div className="eyebrow">{t("Owner view")}</div>
        <h1>{t("Owner report")}</h1>
        <p>{t("The month's sales and the stock on hand, read from this database. Every sum is computed twice and only printed when both agree.")}</p>
      </div>
      <input className="select-control" type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
    </section>
    {report.isLoading && <div className="panel"><div className="eyebrow">{t("Building the report...")}</div></div>}
    {report.error && <div className="callout warning"><CircleAlert size={17} /><div><strong>{t("Report failed")}</strong><p>{report.error.message}</p></div></div>}
    {data && <>
      <section className="metric-grid">
        <MetricCard label={t("Orders")} value={formatNumber(data.orders)} detail={data.monthLabel.en} icon={ClipboardList} />
        <MetricCard label={t("Gross sales")} value={money(data.gross)} detail={`${t("Average")} ${money(data.averageOrder)}`} tone="green" icon={ReceiptText} />
        <MetricCard label={t("Collected")} value={money(data.collected)} detail={`${t("Outstanding")} ${money(data.outstanding)}`} icon={CreditCard} />
        <MetricCard label={t("Stock value")} value={money(data.stock.value)} detail={`${formatNumber(data.stock.units)} ${t("units")} · ${data.stock.outOfStock} ${t("out of stock")}`} icon={Boxes} />
      </section>
      <article className="panel">
        <div className="eyebrow">{t("Verification")}</div>
        <h2>{t("Every sum re-checked")}</h2>
        <div className="table-scroll"><table><tbody>{checks.map((check) => <tr key={check.label.en}><th>{check.label.en}</th><td className="number">{formatNumber(check.first)} / {formatNumber(check.second)} <Pill tone={check.ok ? "positive" : "danger"}>{check.ok ? t("Matches") : t("Differs")}</Pill></td></tr>)}</tbody></table></div>
        <p className="muted">{t("Nothing is printed on this page until the two figures for it agree.")}</p>
      </article>
      <article className="panel">
        <div className="eyebrow">{t("Files")}</div>
        <h2>{t("Take it with you")}</h2>
        <div className="hero-actions">
          <a className="button button-secondary" href={`/api/report/owner.xlsx?month=${month}&lang=ar`} download><FileSpreadsheet size={15} />{t("Arabic Excel")}</a>
          <a className="button button-secondary" href={`/api/report/owner.xlsx?month=${month}&lang=en`} download><FileSpreadsheet size={15} />{t("English Excel")}</a>
          <a className="button button-secondary" href={`/api/report/owner.html?month=${month}&lang=ar`} target="_blank" rel="noreferrer"><FileText size={15} />{t("Print — عربي")}</a>
          <a className="button button-secondary" href={`/api/report/owner.html?month=${month}&lang=en`} target="_blank" rel="noreferrer"><FileText size={15} />{t("Print — English")}</a>
        </div>
        <p className="muted">{t("The print view is laid out for A4 and opens the print dialog on its own. Two pages at most.")}</p>
      </article>
      <article className="panel table-panel">
        <div className="eyebrow">{t("Top products this month")}</div>
        {data.topProducts.length ? <div className="table-scroll"><table><thead><tr><th>{t("Product")}</th><th>{t("Orders")}</th><th>{t("Sales")}</th></tr></thead><tbody>{data.topProducts.map((entry) => <tr key={entry.product}><td>{entry.product}</td><td className="number">{formatNumber(entry.orders)}</td><td className="number">{money(entry.amount)}</td></tr>)}</tbody></table></div> : <EmptyState title={t("No orders in this month")} body={t("Pick another month, or let the store sync fill it.")} action={t("Sync store")} />}
      </article>
      <article className="panel table-panel">
        <div className="eyebrow">{t("Stock on hand")}</div>
        <div className="table-scroll"><table><thead><tr><th>{t("Product")}</th><th>{t("Variant")}</th><th>{t("Qty")}</th><th>{t("Price")}</th><th>{t("Value")}</th></tr></thead><tbody>{data.stock.lines.map((entry) => <tr key={`${entry.title}-${entry.variant}`}><td>{entry.title}</td><td>{entry.variant || "—"}</td><td className="number">{formatNumber(entry.quantity)}</td><td className="number">{money(entry.price)}</td><td className="number">{money(entry.value)}</td></tr>)}</tbody></table></div>
      </article>
    </>}
  </>;
}

function ModulePlaceholder({ module, onAction }: { module: ModuleKey; onAction: (module: ModuleKey) => void }) {
  const content: Record<ModuleKey, { kicker: string; title: string; body: string; action: string; icon: typeof Boxes }> = {
    procurement: { kicker: t("Suppliers & receiving"), title: t("Procurement"), body: t("Purchase orders, GRNs, landed cost, and weighted-average cost are ready to become the next persistent workflow."), action: t("Create purchase order"), icon: ShoppingBag },
    customers: { kicker: t("Customer records"), title: t("Customers"), body: t("Keep customer identity, phone, city, address, and order history together before the next dispatch."), action: t("Add customer"), icon: Users },
    returns: { kicker: t("RTO & post-delivery"), title: t("Returns"), body: t("Track return disposition as restock or quarantine, reverse COGS, and keep refunds visible."), action: t("Record return"), icon: PackageCheck },
    courier: { kicker: t("Carrier settlements"), title: t("Courier"), body: t("Faster is kept as a manual settlement path until a verified API or statement export is available."), action: t("Enter settlement"), icon: Truck },
    accounting: { kicker: t("Journal & chart of accounts"), title: t("Accounting"), body: t("The double-entry model is captured in the ERP foundation. Start with source-linked journal entries once transactions are being recorded."), action: t("View chart of accounts"), icon: CreditCard },
    messages: { kicker: "", title: t("Messages"), body: "", action: "", icon: MessageSquare },
    overview: { kicker: "", title: t("Overview"), body: "", action: "", icon: LayoutDashboard },
    orders: { kicker: "", title: t("Orders"), body: "", action: "", icon: ClipboardList },
    inventory: { kicker: "", title: t("Inventory"), body: "", action: "", icon: Boxes },
    expenses: { kicker: "", title: t("Expenses"), body: "", action: "", icon: ReceiptText },
    backups: { kicker: "", title: t("Backups"), body: "", action: "", icon: Database },
    report: { kicker: "", title: t("Owner report"), body: "", action: "", icon: FileText },
    batches: { kicker: "", title: t("Batches"), body: "", action: "", icon: PackageCheck },
  };
  const item = content[module]; const Icon = item.icon;
  return <section className="placeholder-module"><div className="placeholder-mark"><Icon size={25} /></div><div className="eyebrow">{item.kicker}</div><h1>{item.title}</h1><p>{item.body}</p><button className="button button-primary" onClick={() => onAction(module)}><Plus size={16} /> {item.action}</button><div className="module-note"><CircleAlert size={15} />{t("This module is mapped to the supplied ERP model and will retain the same source-of-truth rules as Inventory.")}</div></section>;
}

function Backups() {
  const utils = trpc.useUtils();
  const statusQuery = trpc.backup.status.useQuery();
  const runBackup = trpc.backup.run.useMutation();
  const [error, setError] = useState("");
  const latest = statusQuery.data?.latest ?? null;
  const recent = statusQuery.data?.recent ?? [];
  const offsite = statusQuery.data?.offsite ?? null;
  const size = (value: number) => value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const run = async () => {
    setError("");
    try {
      await runBackup.mutateAsync();
      await utils.backup.status.invalidate();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Backup failed."));
    }
  };
  return <>
    <section className="page-heading">
      <div>
        <div className="eyebrow">{t("Data safety")}</div>
        <h1>{t("Backups")}</h1>
        <p>{t("A full copy of the database is taken once a day and the last 30 are kept inside it. A second copy leaves the database every night and lands in the owner's email, so losing the database does not lose the business.")}</p>
      </div>
      <button className="button button-primary" onClick={() => void run()} disabled={runBackup.isPending}><Database size={16} /> {runBackup.isPending ? t("Backing up…") : t("Back up now")}</button>
    </section>
    {error && <div className="callout warning"><CircleAlert size={17} /><div><strong>{t("Backup failed")}</strong><p>{error}</p></div></div>}
    <article className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-heading"><div><div className="eyebrow">{t("Outside the database")}</div><h2>{offsite ? t("Copy delivered") : t("Copy not sent yet")}</h2></div><Pill tone={offsite ? "positive" : "warning"}>{offsite ? t("Delivered") : t("Pending")}</Pill></div>
      {offsite ? <div className="detail-list">
        <div className="detail-row"><span>{t("Sent to")}</span><strong>{offsite.recipient}</strong></div>
        <div className="detail-row"><span>{t("Landed")}</span><strong>{when(offsite.createdAt)}</strong></div>
        <div className="detail-row"><span>{t("Files")}</span><strong>{offsite.dumpFilename ?? "database dump"}{offsite.dumpBytes ? ` · ${size(offsite.dumpBytes)}` : ""} + {offsite.exportFilename ?? t("Excel export")}{offsite.exportBytes ? ` · ${size(offsite.exportBytes)}` : ""}</strong></div>
        <div className="detail-row"><span>{t("Covered")}</span><strong>{offsite.tableCount ?? "—"} {t("tables")} · {formatNumber(offsite.rowCount ?? 0)} {t("rows")}</strong></div>
      </div> : <p className="muted">{t("The nightly copy leaves the database and lands in the owner's own email. Until the first one arrives, the only copy is the one inside this database.")}</p>}
      <div className="callout" dir={isRtl() ? "rtl" : "ltr"} style={{ marginTop: 12, textAlign: isRtl() ? "right" : "left" }}>
        <ShieldCheck size={17} />
        <div>
          <strong>{t("If something goes wrong")}</strong>
          <p>{t("Backups run every day and the last 30 are kept. A full copy also leaves the database every night to your email, so it stays with you even if something happens to the system.")}</p>
          <p>{t("If the system goes down: (1) download the latest copy from the button below, or take it from your email. (2) Load the file into a new database. (3) Run the app on it and check the order and stock counts match.")}</p>
          <p>{t("Most important: Shopify still holds the orders, products and stock, so whatever happens to the app, the store's own data is not lost.")}</p>
        </div>
      </div>
    </article>
    <section className="metric-grid">
      <MetricCard label={t("Last backup")} value={latest ? when(latest.createdAt) : t("None yet")} detail={latest ? `${latest.tableCount} ${t("tables")} · ${formatNumber(latest.rowCount)} ${t("rows")} · ${size(latest.sizeBytes)}` : t("The first one runs on the next start")} tone={latest ? "green" : "rust"} icon={Database} />
      <MetricCard label={t("Restore test")} value={latest?.restoreOk === true ? t("Passed") : latest?.restoreOk === false ? t("Failed") : t("Pending")} detail={latest?.restoreNote ?? t("Checks the newest backup automatically")} tone={latest?.restoreOk === true ? "green" : latest?.restoreOk === false ? "rust" : "default"} icon={ShieldCheck} />
      <MetricCard label={t("Copies kept")} value={`${recent.length} / ${statusQuery.data?.retention ?? 30}`} detail={t("Older copies are deleted automatically")} icon={History} />
      <MetricCard label={t("Stored in")} value={t("Postgres")} detail={t("Survives redeploys; the Render disk does not")} icon={Database} />
    </section>
    <article className="panel">
      <div className="eyebrow">{t("Download")}</div>
      <h2>{t("Take a copy with you")}</h2>
      <div className="hero-actions">
        <a className="button button-secondary" href="/api/backup/latest" download><Download size={15} />{t("Latest database backup")}</a>
        <a className="button button-secondary" href="/api/export.xlsx"><FileSpreadsheet size={15} />{t("Excel export (every table)")}</a>
      </div>
      <p className="muted">{t("The backup is a gzipped SQL file that restores into any Postgres database. The Excel file opens in any spreadsheet app.")}</p>
    </article>
    <StoreSync />
    <article className="panel table-panel">
      {recent.length ? <><div className="table-scroll only-desktop"><table><thead><tr><th>#</th><th>{t("Taken")}</th><th>{t("Trigger")}</th><th>{t("Size")}</th><th>{t("Rows")}</th><th>{t("Restore test")}</th></tr></thead><tbody>{recent.map((entry) => <tr key={entry.id}><td><strong>{entry.id}</strong></td><td>{when(entry.createdAt)}</td><td>{entry.kind}</td><td className="number">{size(entry.sizeBytes)}</td><td className="number">{formatNumber(entry.rowCount)}</td><td>{entry.restoreOk === true ? <Pill tone="positive">{t("Passed")}</Pill> : entry.restoreOk === false ? <Pill tone="danger">{t("Failed")}</Pill> : <Pill tone="pending">{t("Pending")}</Pill>}</td></tr>)}</tbody></table></div><div className="card-list only-phone">{recent.map((entry) => <div className="data-card" key={entry.id}><div className="data-card-head"><strong>#{entry.id}</strong><span>{when(entry.createdAt)}</span></div><div className="data-card-row"><span>{t("Trigger")}</span><b>{entry.kind}</b></div><div className="data-card-row"><span>{t("Size")}</span><b>{size(entry.sizeBytes)}</b></div><div className="data-card-row"><span>{t("Rows")}</span><b>{formatNumber(entry.rowCount)}</b></div><div className="data-card-row"><span>{t("Restore test")}</span><b>{entry.restoreOk === true ? t("Passed") : entry.restoreOk === false ? t("Failed") : t("Pending")}</b></div></div>)}</div></> : <EmptyState title={t("No backups yet")} body={t("Run one now, or wait for the daily copy.")} action={t("Back up now")} />}
    </article>
  </>;
}

function Batches() {
  const utils = trpc.useUtils();
  const listQuery = trpc.batches.list.useQuery();
  const createBatch = trpc.batches.create.useMutation();
  const [code, setCode] = useState("");
  const [pickup, setPickup] = useState("");
  const [error, setError] = useState("");
  const rows = listQuery.data ?? [];
  const save = async () => {
    setError("");
    if (!code.trim()) { setError(t("Add the batch number.")); return; }
    try {
      await createBatch.mutateAsync({ code: code.trim(), pickupDate: pickup || undefined });
      setCode(""); setPickup("");
      await utils.batches.list.invalidate();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Could not save the batch."));
    }
  };
  return <>
    <section className="page-heading">
      <div><div className="eyebrow">{t("Courier pickups")}</div><h1>{t("Batches")}</h1><p>{t("A batch is one pickup: one number and one pickup date for every order in it. The closing sheets never carried batch numbers, so this list starts empty and the numbers are written here.")}</p></div>
    </section>
    {error && <div className="callout warning"><CircleAlert size={17} /><div><strong>{t("Batch not saved")}</strong><p>{error}</p></div></div>}
    <article className="panel">
      <div className="eyebrow">{t("New pickup")}</div>
      <h2>{t("Record a batch")}</h2>
      <div className="hero-actions">
        <label>{t("Batch number")}<input value={code} onChange={(event) => setCode(event.target.value)} placeholder={t("e.g. 14")} /></label>
        <label>{t("Pickup date")}<input type="date" value={pickup} onChange={(event) => setPickup(event.target.value)} /></label>
        <button className="button button-primary" onClick={() => void save()} disabled={createBatch.isPending}><Plus size={16} /> {createBatch.isPending ? t("Saving…") : t("Save batch")}</button>
      </div>
      <p className="muted">{t("Orders you put in a batch inherit its pickup date, and the age of a batch is counted from that date, not from the order date.")}</p>
    </article>
    <article className="panel table-panel">
      {rows.length ? <><div className="table-scroll only-desktop"><table><thead><tr><th>{t("Batch")}</th><th>{t("Pickup date")}</th><th>{t("Orders")}</th><th>{t("Value")}</th><th>{t("Note")}</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><strong>{row.code}</strong></td><td>{row.pickupDate ?? "—"}</td><td className="number">{row.orderCount}</td><td className="number">{formatMoney(row.orderValue)}</td><td>{row.note ?? "—"}</td></tr>)}</tbody></table></div><div className="card-list only-phone">{rows.map((row) => <div className="data-card" key={row.id}><div className="data-card-head"><strong>{row.code}</strong><span>{row.pickupDate ?? "—"}</span></div><div className="data-card-row"><span>{t("Orders")}</span><b>{row.orderCount}</b></div><div className="data-card-row"><span>{t("Value")}</span><b>{formatMoney(row.orderValue)}</b></div>{row.note ? <div className="data-card-note">{row.note}</div> : null}</div>)}</div></> : <EmptyState title={t("No batches yet")} body={t("Add the first pickup number and date above; orders assigned to it will show here.")} />}
    </article>
  </>;
}

function Courier() {
  const summaryQuery = trpc.courier.summary.useQuery();
  const data = summaryQuery.data;
  const totals = data?.totals;
  const novCount = (data?.closings ?? []).filter((row) => row.period === "november").length;
  const money = (value: number | null | undefined) => (value === null || value === undefined ? "—" : `${brand.currency} ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value)}`);
  return <>
    <section className="page-heading">
      <div><div className="eyebrow">{t("Faster settlement")}</div><h1>{t("Courier account")}</h1><p>{t("Every closing: what was collected, what shipping took, and what the courier has actually transferred back.")}</p></div>
    </section>
    <section className="metric-grid">
      <MetricCard label={t("Collected in November")} value={money(totals?.collectedNovember)} detail={`${novCount} ${t("closings")}`} tone="green" icon={Truck} />
      <MetricCard label={t("Collected in December")} value={money(totals?.collectedDecember)} detail={t("Closing 1–3.12")} icon={Truck} />
      <MetricCard label={t("Receipts received")} value={money(totals?.transfers)} detail={`${data?.transfers.length ?? 0} ${t("InstaPay receipts")}`} icon={ReceiptText} />
      <MetricCard label={t("Courier says he owes")} value={money(totals?.statedBalance)} detail={t("His number, not derived from the closings")} tone="rust" icon={CircleAlert} />
    </section>
    <article className="panel table-panel">
      <div className="eyebrow">{t("Closings")}</div>
      {data?.closings.length ? <><div className="table-scroll only-desktop"><table><thead><tr><th>{t("Closing")}</th><th>{t("Lines")}</th><th>{t("Orders")}</th><th>{t("Shipping")}</th><th>{t("Collected")}</th><th>{t("Note")}</th></tr></thead><tbody>{data.closings.map((row) => <tr key={row.id}><td><strong>{row.label}</strong></td><td className="number">{row.lines ?? "—"}</td><td className="number">{money(row.ordersTotal)}</td><td className="number">{money(row.shippingDeducted)}</td><td className="number">{money(row.collected)}</td><td>{row.note ?? "—"}</td></tr>)}</tbody></table></div><div className="card-list only-phone">{data.closings.map((row) => <div className="data-card" key={row.id}><div className="data-card-head"><strong>{row.label}</strong><span>{row.lines ?? "—"} {t("lines")}</span></div><div className="data-card-row"><span>{t("Orders")}</span><b>{money(row.ordersTotal)}</b></div><div className="data-card-row"><span>{t("Shipping")}</span><b>{money(row.shippingDeducted)}</b></div><div className="data-card-row"><span>{t("Collected")}</span><b>{money(row.collected)}</b></div>{row.note ? <div className="data-card-note">{row.note}</div> : null}</div>)}</div></> : <EmptyState title={t("No closings imported")} body={t("The courier statement has not been loaded yet.")} />}
    </article>
    <article className="panel table-panel">
      <div className="eyebrow">{t("InstaPay receipts")}</div>
      {data?.transfers.length ? <><div className="table-scroll only-desktop"><table><thead><tr><th>{t("Received")}</th><th>{t("Amount")}</th></tr></thead><tbody>{data.transfers.map((row) => <tr key={row.id}><td>{row.receivedOn}</td><td className="number">{money(row.amount)}</td></tr>)}</tbody></table></div><div className="card-list only-phone">{data.transfers.map((row) => <div className="data-card" key={row.id}><div className="data-card-head"><strong>{row.receivedOn}</strong><span>{money(row.amount)}</span></div></div>)}</div></> : <EmptyState title={t("No receipts yet")} body={t("Receipts are matched to closings by date and amount.")} />}
    </article>
    <article className="panel">
      <div className="eyebrow">{t("Reconciliation")}</div>
      {(data?.reconciliation ?? []).map((row) => <div className="detail-row" key={row.id}><span>{row.label}</span><strong>{money(row.value)}{row.note ? ` · ${row.note}` : ""}</strong></div>)}
    </article>
  </>;
}

function Expenses({ expenses, openNewExpense }: { expenses: Expense[]; openNewExpense: () => void }) {
  return <><section className="page-heading"><div><div className="eyebrow">{t("Operating costs")}</div><h1>{t("Expenses")}</h1><p>{t("Factory, operating, shipping, payroll, and other expenses flow into the ledger.")}</p></div><button className="button button-primary" onClick={openNewExpense}><Plus size={16} />{t("Add expense")}</button></section><article className="panel table-panel">{expenses.length ? <div className="table-scroll"><table><thead><tr><th>{t("Expense")}</th><th>{t("Category")}</th><th>{t("Description")}</th><th>{t("Date")}</th><th>{t("Amount")}</th><th>{t("Status")}</th></tr></thead><tbody>{expenses.map((expense) => <tr key={expense.id}><td><strong>{expense.id}</strong></td><td>{expense.category}</td><td>{expense.description}</td><td>{expense.date}</td><td className="number">{formatMoney(expense.amount)}</td><td><Pill tone="warning">{t("Manual entry")}</Pill></td></tr>)}</tbody></table></div> : <EmptyState title={t("No expense entries yet")} body={t("Add an entry to begin the source-linked ledger flow.")} action={t("Add expense")} />}</article></>;
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError("");
    if (next.length < 8) { setError(t("Use at least 8 characters.")); return; }
    if (next !== confirm) { setError(t("The two new passwords do not match.")); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ current, next }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || t("Could not change the password."));
      setDone(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Could not change the password."));
    } finally {
      setBusy(false);
    }
  };
  if (done) {
    return <div><div className="callout"><Check size={17} /><div><strong>{t("Password changed")}</strong><p>{t("Use the new password the next time you sign in. Anyone signed in on another device has been signed out.")}</p></div></div><button className="button button-primary full-width" onClick={onClose}><Check size={15} />{t("Done")}</button></div>;
  }
  return <div>
    <div className="callout"><ShieldCheck size={17} /><div><strong>{t("Team password")}</strong><p>{t("Everyone signs in with this one password. It is stored as a hash on the server, never as text.")}</p></div></div>
    <label>{t("Current password")}<input type="password" autoFocus value={current} onChange={(event) => setCurrent(event.target.value)} /></label>
    <label>{t("New password")}<input type="password" value={next} onChange={(event) => setNext(event.target.value)} placeholder={t("At least 8 characters")} /></label>
    <label>{t("Repeat the new password")}<input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
    {error && <div className="form-error">{error}</div>}
    <div className="modal-actions">
      <button className="button button-secondary" onClick={onClose}>{t("Cancel")}</button>
      <button className="button button-primary" onClick={() => void submit()} disabled={busy}><Check size={15} /> {busy ? t("Saving…") : t("Change password")}</button>
    </div>
  </div>;
}

function AppDrawer({ onClose, onSync, syncing, context = "sync" }: { onClose: () => void; onSync: () => void; syncing: boolean; context?: ModuleKey | "sync" | "password" }) {
  const isPassword = context === "password";
  // Every status line on this panel comes from the same place the sync writes:
  // the sync_state rows and the counts in the database.
  const status = trpc.shopify.status.useQuery(undefined, { enabled: !isPassword });
  const rows = status.data?.rows ?? [];
  const identity = rows.find((row) => row.key === "shopify.identity");
  const lastFull = rows.find((row) => row.key === "shopify");
  const lastHook = rows.find((row) => row.key === "shopify.webhook");
  const hooks = rows.find((row) => row.key === "shopify.webhooks");
  const connected = Boolean(identity?.lastStatus === "ok" && status.data?.productCount);
  const when = (iso?: string | Date | null) => {
    if (!iso) return t("never");
    const date = new Date(iso);
    const minutes = Math.round((Date.now() - date.getTime()) / 60000);
    if (minutes < 1) return t("just now");
    if (minutes < 60) return ago(minutes);
    return date.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  };
  return <div className="drawer-backdrop" onClick={onClose}><aside className="drawer" onClick={(e) => e.stopPropagation()}>
    <div className="drawer-header"><div><div className="eyebrow">{isPassword ? t("Access") : t("Store connection")}</div><h2>{isPassword ? t("Change password") : t("Shopify")}</h2></div><button aria-label={t("Close details")} className="icon-button" onClick={onClose}><X size={18} /></button></div>
    <div className="drawer-body">{isPassword ? <ChangePassword onClose={onClose} /> : <>
      <div className={connected ? "callout" : "callout warning"}>{connected ? <Check size={17} /> : <CircleAlert size={17} />}<div><strong>{connected ? t("Connected to Shopify") : t("Not connected yet")}</strong><p>{connected ? t("Orders, prices and stock are read from the store. The app never writes back to it.") : t("No successful read from the store has been recorded yet.")}</p></div></div>
      <div className="detail-row"><span>{t("Store")}</span><strong>{identity?.note?.split("·")[0]?.trim() || "—"}</strong></div>
      <div className="detail-row"><span>{t("Credential")}</span><strong>{connected ? t("Dev Dashboard app · 24-hour token, renewed automatically") : t("Not in place")}</strong></div>
      <div className="detail-row"><span>{t("Granted scopes")}</span><strong>{identity?.note?.split("·").slice(1).join("·").trim() || "—"}</strong></div>
      <div className="detail-row"><span>{t("Last full sync")}</span><strong>{when(lastFull?.lastRunAt)} · {lastFull?.lastStatus ?? "—"}</strong></div>
      <div className="detail-row"><span>{t("Last live update")}</span><strong>{lastHook?.lastRunAt ? `${when(lastHook.lastRunAt)} · ${lastHook.note ?? ""}` : t("no webhook yet")}</strong></div>
      <div className="detail-row"><span>{t("Webhooks")}</span><strong>{hooks?.note ?? t("not registered")}</strong></div>
      <div className="detail-row"><span>{t("Last pulled")}</span><strong>{lastFull?.note ?? "—"}</strong></div>
      <div className="detail-row"><span>{t("In the app now")}</span><strong>{status.data?.orderCount ?? 0} {t("store orders")} · {status.data?.productCount ?? 0} {t("variants")} · {status.data?.stocked ?? 0} {t("with stock")}</strong></div>
      <button className="button button-primary full-width" onClick={onSync} disabled={syncing}><RefreshCw size={15} /> {syncing ? t("Syncing…") : t("Sync store now")}</button>
      <p className="muted" style={{ fontSize: 11 }}>{t("Batch, courier and collected figures are the team's own and are never overwritten by a sync.")}</p>
    </>}</div>
  </aside></div>;

}

export default function Home() {
  const [activeModule, setActiveModule] = useState<ModuleKey>("overview");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [focus, setFocus] = useState<{ type: string; id: string; label?: string } | null>(null);
  const searchResults = trpc.search.query.useQuery({ q: term }, { enabled: term.trim().length > 1 });
  const [drawerContext, setDrawerContext] = useState<ModuleKey | "sync" | "password">("sync");
  const [mobileNav, setMobileNav] = useState(false);
  const [modal, setModal] = useState<"expense" | null>(null);
  const [orderStatus, setOrderStatus] = useState<string | undefined>(undefined);
  const [inventoryFilter, setInventoryFilter] = useState<"all" | "sold-out" | "in-stock" | undefined>(undefined);
  const [language, setLanguage] = useLanguage();
  useEffect(() => {
    initLanguage();
  }, []);
  const [actionError, setActionError] = useState("");

  const utils = trpc.useUtils();
  const { logout } = useAuth();
  const ordersQuery = trpc.orders.list.useQuery();
  const expensesQuery = trpc.expenses.list.useQuery();
  const catalogQuery = trpc.catalog.list.useQuery();
  const createOrder = trpc.orders.create.useMutation();
  const createExpense = trpc.expenses.create.useMutation();
  const catalogSync = trpc.catalog.sync.useMutation();
  const conn = useStoreConnection();

  const orders: Order[] = useMemo(
    () =>
      (ordersQuery.data ?? []).map((row) => ({
        id: row.id,
        customer: row.customer,
        product: row.product ?? "",
        amount: row.amount,
        status: row.status,
        payment: row.payment,
        created: row.created ?? "",
        source: row.source,
        imageUrl: row.imageUrl ?? null,
        items: row.items ?? [],
        area: row.area ?? null,
        orderDate: row.orderDate ?? null,
        closingDate: row.closingDate ?? null,
        batchNo: row.batchNo ?? null,
        batchPickup: row.batchPickup ?? null,
        shipping: row.shipping ?? null,
        collected: row.collected ?? null,
        returned: row.returned ?? null,
        refundAmount: row.refundAmount ?? null,
      })),
    [ordersQuery.data],
  );
  const expenses: Expense[] = useMemo(
    () =>
      (expensesQuery.data ?? []).map((row) => ({
        id: row.id,
        category: row.category,
        description: row.description,
        amount: Number(row.amount),
        status: row.status,
        date: row.spentOn,
      })),
    [expensesQuery.data],
  );
  const catalog: CatalogItem[] = useMemo(
    () =>
      (catalogQuery.data ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        variantTitle: row.variantTitle,
        sku: row.sku,
        price: Number(row.price),
        available: row.available,
        handle: row.handle,
      })),
    [catalogQuery.data],
  );

  const shopifyCount = orders.filter((order) => order.source === "shopify").length;
  const loadError = ordersQuery.error ?? expensesQuery.error ?? catalogQuery.error ?? null;
  const activeLabel = t(navItems.find((item) => item.key === activeModule)?.label ?? t("Overview"));
  const go = (module: ModuleKey) => { goModule(module); };
  const goTo = (module: ModuleKey) => { setOrderStatus(undefined); setInventoryFilter(undefined); setActiveModule(module); };
  const goModule = (module: ModuleKey) => { goTo(module); setMobileNav(false); };
  const openDrawer = (context: ModuleKey | "sync" | "password" = "sync") => { setDrawerContext(context); setDrawerOpen(true); };
  const syncStore = async () => {
    setActionError("");
    try {
      await catalogSync.mutateAsync();
      await utils.catalog.invalidate();
      setDrawerOpen(false);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("Store sync failed."));
    }
  };
  const saveEntry = async (entry: Order | Expense) => {
    setActionError("");
    try {
      if (modal === "order") {
        const order = entry as Order;
        await createOrder.mutateAsync({
          customer: order.customer,
          product: order.product || undefined,
          amount: order.amount,
          payment: order.payment === "PREPAID" ? "PREPAID" : "COD",
          status: order.status,
        });
        await utils.orders.invalidate();
      } else {
        const expense = entry as Expense;
        await createExpense.mutateAsync({
          description: expense.description,
          category: expense.category,
          amount: expense.amount,
        });
        await utils.expenses.invalidate();
      }
      setModal(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("Could not save the entry."));
    }
  };
  const changeLanguage = (next: "en" | "ar") => { setLanguage(next); localStorage.setItem("erp-language", next); };
  const productOptions = useMemo(() => Array.from(new Set(catalog.map((item) => item.title))), [catalog]);

  return <div className="erp-app" dir={language === "ar" ? "rtl" : "ltr"}>
    <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
      <div className="brand-lockup"><div className="brand-rule" /><div><span className="brand-name">{brandUpper}</span><span className="brand-sub">{brand.subtitle.toUpperCase()}</span></div></div>
      <div className="workspace-switch"><span className="avatar">{brand.initials}</span><div><strong>{brand.name} team</strong><small>{t("Shared workspace")}</small></div><ChevronDown size={14} className="muted" /></div>
      <nav className="main-nav">{navItems.map(({ key, label, icon: Icon }) => <button key={key} className={`nav-item ${activeModule === key ? "active" : ""}`} onClick={() => go(key)}><Icon size={17} /><span>{t(label)}</span></button>)}</nav>
      <div className="sidebar-bottom"><div className="sidebar-source"><div className="eyebrow">{t("Data source")}</div><strong>{t(conn.connected ? t("Store connected") : t("No store yet"))}</strong><span>{conn.variantCount} {t("variants")} · {conn.orderCount} {t("Orders")}</span></div><button className="nav-item" onClick={() => openDrawer()}><Settings2 size={17} /><span>{t("Settings")}</span></button><button className="nav-item" onClick={() => openDrawer("password")}><ShieldCheck size={17} /><span>{t("Password")}</span></button><button className="nav-item" onClick={() => void logout()}><LogOut size={17} /><span>{t("Sign out")}</span></button></div>
    </aside>
    {mobileNav && <div className="mobile-overlay" onClick={() => setMobileNav(false)} />}
    <main className="main-content">
      <header className="topbar"><button aria-label={t("Open navigation")} className="mobile-menu" onClick={() => setMobileNav(true)}><Menu size={19} /></button><div className="breadcrumb"><span>{brand.name}</span><span>/</span><strong>{activeLabel}</strong></div><div className="topbar-actions"><button className="icon-button search-open" aria-label={t("Search")} onClick={() => setSearchOpen(true)}><Search size={18} /></button><button className="language-toggle top-language" onClick={() => changeLanguage(language === "en" ? "ar" : "en")}><Languages size={14} /> {language === "en" ? "العربية" : "English"}</button><span className="sync-status"><span className="status-dot" /> {t(catalogSync.isPending ? t("Syncing store") : conn.connected ? t("Store connected") : t("No store connection"))}</span><div className="top-avatar" title={t("Shared team session")}>{brand.initials}</div></div></header>
      <div className="content-wrap">{loadError && <div className="callout warning"><CircleAlert size={17} /><div><strong>{t("Database unavailable")}</strong><p>{loadError.message}</p></div></div>}{actionError && <div className="callout warning"><CircleAlert size={17} /><div><strong>{t("Action failed")}</strong><p>{actionError}</p></div></div>}{activeModule === "overview" && <Overview catalog={catalog} orders={orders} expenses={expenses} onSync={() => void syncStore()} onOpenConnection={() => openDrawer("sync")} onViewAll={() => setActiveModule("orders")} syncing={catalogSync.isPending} onTile={(tile) => {
      if (tile === "catalog") { setInventoryFilter("all"); setActiveModule("inventory"); return; }
      if (tile === "soldout") { setInventoryFilter("sold-out"); setActiveModule("inventory"); return; }
      if (tile === "open") { setOrderStatus("open"); setActiveModule("orders"); return; }
      setActiveModule("expenses");
    }} />}{activeModule === "inventory" && <Inventory catalog={catalog} onSync={() => void syncStore()} syncing={catalogSync.isPending} focus={focus} initialFilter={inventoryFilter} />}{activeModule === "messages" && <Messages />}{activeModule === "orders" && <Orders orders={orders} focus={focus} initialStatus={orderStatus} />}{activeModule === "expenses" && <Expenses expenses={expenses} openNewExpense={() => setModal("expense")} />}{activeModule === "report" && <OwnerReportPage />}{activeModule === "backups" && <Backups />}{activeModule === "batches" && <Batches />}{activeModule === "courier" && <Courier />}{!["overview", "messages", "inventory", "orders", "expenses", "backups", "batches", "courier", "report"].includes(activeModule) && <ModulePlaceholder module={activeModule} onAction={(module) => openDrawer(module)} />}</div>
    </main>
    {searchOpen && <div className="search-backdrop" onClick={() => setSearchOpen(false)}><div className="search-panel" onClick={(event) => event.stopPropagation()}>
      <div className="search-panel-head"><Search size={17} /><input autoFocus value={term} onChange={(event) => setTerm(event.target.value)} placeholder="ابحث: رقم أوردر، عميل، موبايل، منتج، SKU، بند مصاريف" /><button className="icon-button" onClick={() => setSearchOpen(false)} aria-label={t("Close search")}><X size={18} /></button></div>
      <div className="search-results">
        {term.trim().length < 2 ? <p className="muted search-hint">اكتب حرفين على الأقل. البحث بيشتغل على الأوردرات والعملاء والمنتجات والمصاريف والباتشات.</p> : searchResults.isFetching ? <p className="muted search-hint">بيدور…</p> : (searchResults.data?.hits.length ?? 0) === 0 ? <p className="muted search-hint">مفيش نتايج لـ "{term}".</p> : searchResults.data?.hits.map((hit) => <button className="search-hit" key={`${hit.type}-${hit.id}`} onClick={() => {
          setSearchOpen(false); setTerm("");
          if (hit.type === "order") { setActiveModule("orders"); setFocus({ type: "order", id: hit.id }); }
          else if (hit.type === "customer") { setActiveModule("orders"); setFocus({ type: "customer", id: hit.id }); }
          else if (hit.type === "product") { setActiveModule("inventory"); setFocus({ type: "product", id: hit.id, label: hit.label }); }
          else if (hit.type === "expense") setActiveModule("expenses");
          else if (hit.type === "batch") setActiveModule("batches");
        }}><span className="search-hit-type">{hit.type === "order" ? "أوردر" : hit.type === "product" ? "منتج" : hit.type === "customer" ? "عميل" : hit.type === "expense" ? "مصروف" : "باتش"}</span><span className="search-hit-body"><strong>{hit.label}</strong><small>{hit.sub}</small></span></button>)}
      </div>
    </div></div>}
    {drawerOpen && <AppDrawer context={drawerContext} onClose={() => setDrawerOpen(false)} onSync={() => void syncStore()} syncing={catalogSync.isPending} />}
    {modal && <EntryModal type="expense" productOptions={productOptions} onClose={() => setModal(null)} onSave={(entry) => void saveEntry(entry)} />}
  </div>;
}

function EntryModal({ type, productOptions, onClose, onSave }: { type: "expense"; productOptions: string[]; onClose: () => void; onSave: (entry: Order | Expense) => Promise<void> | void }) {
  const [name, setName] = useState(""); const [amount, setAmount] = useState(""); const [category, setCategory] = useState(type === "expense" ? "Operating" : "COD"); const [product, setProduct] = useState(productOptions[0] ?? ""); const [error, setError] = useState("");
  const submit = async () => { const numericAmount = Number(amount); if (!name.trim()) { setError(type === "order" ? t("Add a customer name.") : t("Add a description.")); return; } if (!Number.isFinite(numericAmount) || numericAmount <= 0) { setError(t("Enter a positive amount.")); return; } if (type === "order") await onSave({ id: `${brand.initials}-${String(Date.now()).slice(-5)}`, customer: name.trim(), product, amount: numericAmount, status: t("Confirmed"), payment: category, created: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) }); else await onSave({ id: `EXP-${String(Date.now()).slice(-4)}`, category, description: name.trim(), amount: numericAmount, status: "Manual entry", date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) }); };
  return <div className="modal-backdrop" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}><div className="modal-heading"><div><div className="eyebrow">{t("Workspace entry")}</div><h2>{type === "order" ? t("New order") : t("Add expense")}</h2></div><button aria-label={t("Close entry form")} className="icon-button" onClick={onClose}><X size={18} /></button></div><label>{type === "order" ? t("Customer name") : "Description"}<input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder={type === "order" ? t("e.g. Nour Hassan") : t("e.g. packaging materials")} /></label><label>Amount ({brand.currency})<input type="number" min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(""); }} placeholder="0" /></label>{type === "order" && productOptions.length > 0 && <label>{t("Product")}<select value={product} onChange={(e) => setProduct(e.target.value)}>{productOptions.map((option) => <option key={option}>{option}</option>)}</select></label>}<label>{type === "order" ? t("Payment method") : "Category"}<select value={category} onChange={(e) => setCategory(e.target.value)}>{type === "order" ? <><option>{t("COD")}</option><option>{t("PREPAID")}</option></> : <><option>{t("Operating")}</option><option>{t("Shipping")}</option><option>{t("Marketing")}</option><option>{t("Payroll")}</option><option>{t("Other")}</option></>}</select></label>{error && <div className="form-error">{error}</div>}<div className="modal-actions"><button className="button button-secondary" onClick={onClose}>{t("Cancel")}</button><button className="button button-primary" onClick={submit}><Check size={15} />{t("Save entry")}</button></div></div></div>;
}
