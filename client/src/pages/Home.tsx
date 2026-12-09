import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import {
  ArrowDownRight,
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
} from "lucide-react";
import { inventorySeed, productNames, sourceNotes, type InventoryItem } from "@/data";

type ModuleKey = "overview" | "orders" | "inventory" | "procurement" | "customers" | "returns" | "courier" | "expenses" | "accounting";
type Order = { id: string; customer: string; product: string; amount: number; status: string; payment: string; created: string; source?: string };
type Expense = { id: string; category: string; description: string; amount: number; status: string; date: string };

const navItems: { key: ModuleKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "orders", label: "Orders", icon: ClipboardList },
  { key: "inventory", label: "Inventory", icon: Boxes },
  { key: "procurement", label: "Procurement", icon: ShoppingBag },
  { key: "customers", label: "Customers", icon: Users },
  { key: "returns", label: "Returns", icon: PackageCheck },
  { key: "courier", label: "Courier", icon: Truck },
  { key: "expenses", label: "Expenses", icon: ReceiptText },
  { key: "accounting", label: "Accounting", icon: CreditCard },
];


const formatNumber = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
const formatMoney = (value: number) => value === 0 ? "—" : `EGP ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value)}`;
const statusClass = (status: string) => status.toLowerCase().replaceAll(" ", "-");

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

function MetricCard({ label, value, detail, tone = "default", icon: Icon }: { label: string; value: string; detail: string; tone?: string; icon: typeof Boxes }) {
  return <article className={`metric-card metric-${tone}`}>
    <div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={16} /></span></div>
    <strong>{value}</strong>
    <div className="metric-detail">{detail}</div>
  </article>;
}

function Overview({ inventory, orders, expenses, onSync }: { inventory: InventoryItem[]; orders: Order[]; expenses: Expense[]; onSync: () => void }) {
  const totalOnHand = inventory.reduce((sum, item) => sum + item.onHand, 0);
  const lowStock = inventory.filter((item) => item.onHand < 5);
  const orderValue = orders.reduce((sum, order) => sum + order.amount, 0);
  const expenseValue = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const products = new Set(inventory.map((item) => item.item)).size;
  return <>
    <section className="hero-row">
      <div>
        <div className="eyebrow">Wednesday, 09 December 2026 · Be Native HQ</div>
        <h1>Today’s operating picture<span className="olive-dot">.</span></h1>
        <p className="lede">A single view across inventory, orders, fulfillment, and the ledger.</p>
      </div>
      <div className="hero-actions">
        <button className="button button-secondary" onClick={onSync}><RefreshCw size={15} /> Check Shopify</button>
        <button className="button button-primary"><Plus size={16} /> New activity</button>
      </div>
    </section>

    <section className="metric-grid">
      <MetricCard label="On-hand units" value={formatNumber(totalOnHand)} detail={`${products} products · tracker source`} tone="green" icon={Boxes} />
      <MetricCard label="Open orders" value={formatNumber(orders.length)} detail={orders.length ? formatMoney(orderValue) : "No confirmed rows yet"} icon={ClipboardList} />
      <MetricCard label="Low-stock variants" value={formatNumber(lowStock.length)} detail={lowStock.length ? "Review replenishment" : "Nothing below reorder level"} tone={lowStock.length ? "rust" : "green"} icon={CircleAlert} />
      <MetricCard label="Recorded expenses" value={formatMoney(expenseValue)} detail={expenses.length ? `${expenses.length} entries` : "No confirmed rows yet"} icon={ReceiptText} />
    </section>

    <section className="dashboard-grid">
      <article className="panel chart-panel">
        <div className="panel-heading"><div><div className="eyebrow">Inventory movement</div><h2>Stock position</h2></div><Pill tone="pending">Manual cost fields</Pill></div>
        <div className="chart-wrap">
          <div className="chart-axis"><span>50</span><span>25</span><span>0</span></div>
          <div className="bars" aria-label="Inventory units by product">
            {Array.from(new Set(inventory.map((item) => item.item))).map((product, index) => {
              const qty = inventory.filter((item) => item.item === product).reduce((sum, item) => sum + item.onHand, 0);
              const height = Math.max(10, Math.min(100, qty * 1.8));
              return <div className="bar-column" key={product}><div className="bar-value">{qty}</div><div className="bar" style={{ height: `${height}%`, animationDelay: `${index * 40}ms` }} /><span>{product.split(" ").slice(0, 2).join(" ")}</span></div>;
            })}
          </div>
        </div>
        <div className="panel-footnote"><span className="legend-dot moss" /> Current on-hand from supplied tracker <span className="muted">· prices and cost are not confirmed</span></div>
      </article>

      <article className="panel sync-panel">
        <div className="panel-heading"><div><div className="eyebrow">Connections</div><h2>Data health</h2></div><Settings2 size={18} className="muted" /></div>
        <div className="sync-list">
          <div className="sync-row"><span className="source-mark shopify-mark">S</span><div><strong>Shopify</strong><small>Read-only connector · orders and inventory import</small></div><Pill tone="positive">Connected</Pill></div>
          <div className="sync-row"><span className="source-mark tracker-mark">X</span><div><strong>Be Native tracker</strong><small>Inventory loaded · {sourceNotes.inventoryRows} variants</small></div><Pill tone="positive">Loaded</Pill></div>
          <div className="sync-row"><span className="source-mark courier-mark">F</span><div><strong>Faster Delivery</strong><small>Settlement input path</small></div><Pill tone="pending">Manual</Pill></div>
        </div>
        <button className="button button-quiet full-width" onClick={onSync}>View connection details <ArrowUpRight size={14} /></button>
      </article>
    </section>

    <section className="dashboard-grid lower-grid">
      <article className="panel">
        <div className="panel-heading"><div><div className="eyebrow">Exceptions</div><h2>Needs attention</h2></div><Pill>{lowStock.length} items</Pill></div>
        {lowStock.length ? <div className="mini-list">{lowStock.slice(0, 5).map((item) => <div className="mini-row" key={item.code}><div><strong>{item.item}</strong><small>{item.variant} · {item.code}</small></div><span className="number rust-text">{item.onHand} left</span></div>)}</div> : <EmptyState title="No stock exceptions" body="Inventory has no confirmed low-stock rows at the current threshold." />}
      </article>
      <article className="panel">
        <div className="panel-heading"><div><div className="eyebrow">Recent activity</div><h2>Latest entries</h2></div><button className="text-button">View all <ArrowUpRight size={14} /></button></div>
        {orders.length || expenses.length ? <div className="mini-list">{[...orders.map((order) => ({ label: order.id, detail: order.customer, amount: order.amount })), ...expenses.map((expense) => ({ label: expense.id, detail: expense.description, amount: expense.amount }))].slice(0, 5).map((entry) => <div className="mini-row" key={entry.label}><div><strong>{entry.label}</strong><small>{entry.detail}</small></div><span className="number">{formatMoney(entry.amount)}</span></div>)}</div> : <EmptyState title="Activity will appear here" body="Add an order or expense to start building the operational timeline." />}
      </article>
    </section>
  </>;
}

function Inventory({ inventory }: { inventory: InventoryItem[] }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "low">("all");
  const filtered = inventory.filter((item) => {
    const matches = `${item.code} ${item.item} ${item.variant}`.toLowerCase().includes(query.toLowerCase());
    return matches && (filter === "all" || item.onHand < 5);
  });
  const totalOnHand = inventory.reduce((sum, item) => sum + item.onHand, 0);
  return <>
    <section className="page-heading"><div><div className="eyebrow">Catalog & stock</div><h1>Inventory</h1><p>50 variant rows loaded from the Be Native tracker. Costs and sale prices remain manual inputs until verified.</p></div><button className="button button-primary"><Plus size={16} /> Receive stock</button></section>
    <section className="metric-grid compact"><MetricCard label="Variants" value={formatNumber(inventory.length)} detail="Across 13 products" icon={Boxes} /><MetricCard label="On hand" value={formatNumber(totalOnHand)} detail="Opening quantity from tracker" tone="green" icon={PackageCheck} /><MetricCard label="Low stock" value={formatNumber(inventory.filter((item) => item.onHand < 5).length)} detail="Threshold: below 5 units" tone="rust" icon={CircleAlert} /></section>
    <article className="panel table-panel">
      <div className="table-toolbar"><div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search SKU, product, or variant" /></div><div className="toolbar-actions"><button className={`filter-button ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>All variants</button><button className={`filter-button ${filter === "low" ? "active" : ""}`} onClick={() => setFilter("low")}>Low stock</button><span className="filter-button" title="Warehouse selection will be enabled when warehouse master data is connected"><ChevronDown size={14} /> Main warehouse · pending</span></div></div>
      <div className="table-scroll"><table><thead><tr><th>SKU / code</th><th>Product</th><th>Variant</th><th className="align-right">On hand</th><th className="align-right">Reserved</th><th>Cost</th><th>Sale price</th><th>Status</th></tr></thead><tbody>{filtered.map((item) => <tr key={item.code}><td><strong className="mono">{item.code}</strong></td><td>{item.item}</td><td>{item.variant}</td><td className="align-right number">{item.onHand}</td><td className="align-right number muted">Manual</td><td className="muted">{item.unitCost ? formatMoney(item.unitCost) : "Manual"}</td><td className="muted">{item.salePrice ? formatMoney(item.salePrice) : "Manual"}</td><td>{item.onHand < 5 ? <Pill tone="danger">Low stock</Pill> : <Pill tone="positive">Healthy</Pill>}</td></tr>)}</tbody></table></div>
      <div className="table-footer">Showing {filtered.length} of {inventory.length} variants <span>Source: {sourceNotes.tracker}</span></div>
    </article>
  </>;
}

function Orders({ orders, openNewOrder }: { orders: Order[]; openNewOrder: () => void }) {
  const [status, setStatus] = useState("All statuses");
  const [query, setQuery] = useState("");
  const filtered = orders.filter((order) => (status === "All statuses" || order.status === status) && `${order.id} ${order.customer} ${order.product}`.toLowerCase().includes(query.toLowerCase()));
  return <>
    <section className="page-heading"><div><div className="eyebrow">Sales operations</div><h1>Orders</h1><p>Every order moves from confirmation to dispatch, delivery, or return.</p></div><button className="button button-primary" onClick={openNewOrder}><Plus size={16} /> New order</button></section>
    <article className="panel table-panel"><div className="table-toolbar"><div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search orders or customers" /></div><div className="toolbar-actions"><div className="eyebrow">{orders.length ? `${orders.length} confirmed orders` : "No confirmed orders in tracker"}</div><select className="select-control" value={status} onChange={(e) => setStatus(e.target.value)}><option>All statuses</option><option>Confirmed</option><option>Packing</option><option>Shipped</option><option>Delivered</option><option>Returned</option></select></div></div>{filtered.length ? <div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Product</th><th>Created</th><th>Payment</th><th>Amount</th><th>Status</th></tr></thead><tbody>{filtered.map((order) => <tr key={order.id}><td><strong>{order.id}</strong></td><td>{order.customer}</td><td>{order.product}</td><td>{order.created}</td><td>{order.payment}</td><td className="number">{formatMoney(order.amount)}</td><td><Pill tone={order.status === "Delivered" ? "positive" : "warning"}>{order.status}</Pill></td></tr>)}</tbody></table></div> : <EmptyState title="Order pipeline is clear" body="The tracker contained no confirmed order rows. Use New order to add a workspace entry, or connect Shopify when the Admin API token is ready." action="Add first order" />}</article>
  </>;
}

function ModulePlaceholder({ module, onAction }: { module: ModuleKey; onAction: (module: ModuleKey) => void }) {
  const content: Record<ModuleKey, { kicker: string; title: string; body: string; action: string; icon: typeof Boxes }> = {
    procurement: { kicker: "Suppliers & receiving", title: "Procurement", body: "Purchase orders, GRNs, landed cost, and weighted-average cost are ready to become the next persistent workflow.", action: "Create purchase order", icon: ShoppingBag },
    customers: { kicker: "Customer records", title: "Customers", body: "Keep customer identity, phone, city, address, and order history together before the next dispatch.", action: "Add customer", icon: Users },
    returns: { kicker: "RTO & post-delivery", title: "Returns", body: "Track return disposition as restock or quarantine, reverse COGS, and keep refunds visible.", action: "Record return", icon: PackageCheck },
    courier: { kicker: "Carrier settlements", title: "Courier", body: "Faster is kept as a manual settlement path until a verified API or statement export is available.", action: "Enter settlement", icon: Truck },
    accounting: { kicker: "Journal & chart of accounts", title: "Accounting", body: "The double-entry model is captured in the ERP foundation. Start with source-linked journal entries once transactions are being recorded.", action: "View chart of accounts", icon: CreditCard },
    overview: { kicker: "", title: "Overview", body: "", action: "", icon: LayoutDashboard },
    orders: { kicker: "", title: "Orders", body: "", action: "", icon: ClipboardList },
    inventory: { kicker: "", title: "Inventory", body: "", action: "", icon: Boxes },
    expenses: { kicker: "", title: "Expenses", body: "", action: "", icon: ReceiptText },
  };
  const item = content[module]; const Icon = item.icon;
  return <section className="placeholder-module"><div className="placeholder-mark"><Icon size={25} /></div><div className="eyebrow">{item.kicker}</div><h1>{item.title}</h1><p>{item.body}</p><button className="button button-primary" onClick={() => onAction(module)}><Plus size={16} /> {item.action}</button><div className="module-note"><CircleAlert size={15} /> This module is mapped to the supplied ERP model and will retain the same source-of-truth rules as Inventory.</div></section>;
}

function Expenses({ expenses, openNewExpense }: { expenses: Expense[]; openNewExpense: () => void }) {
  return <><section className="page-heading"><div><div className="eyebrow">Operating costs</div><h1>Expenses</h1><p>Factory, operating, shipping, payroll, and other expenses flow into the ledger.</p></div><button className="button button-primary" onClick={openNewExpense}><Plus size={16} /> Add expense</button></section><article className="panel table-panel">{expenses.length ? <div className="table-scroll"><table><thead><tr><th>Expense</th><th>Category</th><th>Description</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>{expenses.map((expense) => <tr key={expense.id}><td><strong>{expense.id}</strong></td><td>{expense.category}</td><td>{expense.description}</td><td>{expense.date}</td><td className="number">{formatMoney(expense.amount)}</td><td><Pill tone="warning">Manual entry</Pill></td></tr>)}</tbody></table></div> : <EmptyState title="No expense entries yet" body="The supplied tracker had no confirmed expense rows. Add an entry to begin the source-linked ledger flow." action="Add expense" />}</article></>;
}

function AppDrawer({ onClose, onSync, context = "sync" }: { onClose: () => void; onSync: () => void; context?: ModuleKey | "sync" }) {
  const moduleCopy: Partial<Record<ModuleKey, { kicker: string; title: string; body: string; label: string }>> = {
    procurement: { kicker: "Procurement workflow", title: "Purchase order setup", body: "The operating model is ready for supplier, warehouse, expected shipping, line items, GRN receiving, and landed-cost allocation. Persistent entry will be enabled with the database workflow.", label: "Review procurement model" },
    customers: { kicker: "Customer workflow", title: "Customer records", body: "Customer identity, phone, city, address, order history, and delivery context belong here. No customer rows were present in the supplied tracker.", label: "Review customer model" },
    returns: { kicker: "Returns workflow", title: "Return disposition", body: "RTO and post-delivery returns will record restock versus quarantine, refund amount, carrier cost, and reversed COGS.", label: "Review return model" },
    courier: { kicker: "Carrier workflow", title: "Faster settlement input", body: "Faster stays manual until the business provides a verified API or statement export. Settlement rows will reconcile collected COD, shipping deductions, RTO fees, and net payout.", label: "Acknowledge manual path" },
    accounting: { kicker: "Accounting workflow", title: "Source-linked journal", body: "The ERP model includes accounts, journal entries, and journal lines. The next persistent phase will post balanced entries from GRN, order, return, settlement, expense, and adjustment sources.", label: "Review accounting model" },
  };
  const copy = context === "sync" ? null : moduleCopy[context];
  return <div className="drawer-backdrop" onClick={onClose}><aside className="drawer" onClick={(e) => e.stopPropagation()}><div className="drawer-header"><div><div className="eyebrow">{copy?.kicker ?? "Connection detail"}</div><h2>{copy?.title ?? "Shopify read-only sync"}</h2></div><button aria-label="Close details" className="icon-button" onClick={onClose}><X size={18} /></button></div><div className="drawer-body">{copy ? <><div className="callout"><CircleAlert size={17} /><div><strong>Mapped, not yet persistent</strong><p>{copy.body}</p></div></div><div className="detail-row"><span>Source status</span><strong>ERP model captured · manual workspace mode</strong></div><div className="detail-row"><span>Next step</span><strong>Connect this module to the managed database and role permissions.</strong></div><button className="button button-primary full-width" onClick={onClose}><Check size={15} /> {copy.label}</button></> : <><div className="callout"><Check size={17} /><div><strong>Shopify connector authorized</strong><p>Use the sync action to read the latest orders and active product inventory into this workspace. Shopify remains read-only from the ERP.</p></div></div><div className="detail-row"><span>Store</span><strong>BE NATIVE · 31b1d6-2.myshopify.com</strong></div><div className="detail-row"><span>Imported data</span><strong>Orders and active product variants · saved to Postgres</strong></div><div className="detail-row"><span>Last trusted source</span><strong>Shopify connector plus Be Native tracker workbook</strong></div><button className="button button-primary full-width" onClick={onSync}><RefreshCw size={15} /> Sync orders & inventory</button></>}</div></aside></div>;
}

export default function Home() {
  const [activeModule, setActiveModule] = useState<ModuleKey>("overview");
  const [inventory] = useState(inventorySeed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerContext, setDrawerContext] = useState<ModuleKey | "sync">("sync");
  const [mobileNav, setMobileNav] = useState(false);
  const [modal, setModal] = useState<"order" | "expense" | null>(null);
  const [language, setLanguage] = useState<"en" | "ar">(() => (localStorage.getItem("benative-language") as "en" | "ar") || "en");
  const [actionError, setActionError] = useState("");

  const utils = trpc.useUtils();
  const { logout } = useAuth();
  const ordersQuery = trpc.orders.list.useQuery();
  const expensesQuery = trpc.expenses.list.useQuery();
  const createOrder = trpc.orders.create.useMutation();
  const createExpense = trpc.expenses.create.useMutation();
  const shopifySync = trpc.shopify.sync.useMutation();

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

  const shopifyCount = orders.filter((order) => order.source === "shopify").length;
  const loadError = ordersQuery.error ?? expensesQuery.error ?? null;
  const activeLabel = navItems.find((item) => item.key === activeModule)?.label ?? "Overview";
  const overviewProps = useMemo(() => ({ inventory, orders, expenses }), [inventory, orders, expenses]);
  const go = (module: ModuleKey) => { setActiveModule(module); setMobileNav(false); };
  const openDrawer = (context: ModuleKey | "sync" = "sync") => { setDrawerContext(context); setDrawerOpen(true); };
  const syncShopify = async () => {
    setActionError("");
    try {
      await shopifySync.mutateAsync();
      await utils.orders.invalidate();
      setDrawerOpen(false);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Shopify sync failed.");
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
      setActionError(error instanceof Error ? error.message : "Could not save the entry.");
    }
  };
  const changeLanguage = (next: "en" | "ar") => { setLanguage(next); localStorage.setItem("benative-language", next); };

  return <div className="erp-app">
    <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
      <div className="brand-lockup"><div className="brand-rule" /><div><span className="brand-name">BE NATIVE</span><span className="brand-sub">OPERATIONS ERP</span></div></div>
      <div className="workspace-switch"><span className="avatar">BN</span><div><strong>Be Native team</strong><small>Shared workspace</small></div><ChevronDown size={14} className="muted" /></div>
      <nav className="main-nav">{navItems.map(({ key, label, icon: Icon }) => <button key={key} className={`nav-item ${activeModule === key ? "active" : ""}`} onClick={() => go(key)}><Icon size={17} /><span>{label}</span>{key === "inventory" && inventory.filter((item) => item.onHand < 5).length > 0 && <span className="nav-count">{inventory.filter((item) => item.onHand < 5).length}</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="sidebar-source"><div className="eyebrow">Data source</div><strong>Tracker loaded</strong><span>{sourceNotes.inventoryRows} variants · {sourceNotes.ordersConfirmed} orders</span></div><button className="nav-item" onClick={() => openDrawer()}><Settings2 size={17} /><span>Settings</span></button><button className="nav-item" onClick={() => void logout()}><LogOut size={17} /><span>Sign out</span></button></div>
    </aside>
    {mobileNav && <div className="mobile-overlay" onClick={() => setMobileNav(false)} />}
    <main className="main-content">
      <header className="topbar"><button aria-label="Open navigation" className="mobile-menu" onClick={() => setMobileNav(true)}><Menu size={19} /></button><div className="breadcrumb"><span>Be Native</span><span>/</span><strong>{activeLabel}</strong></div><div className="topbar-actions"><button className="language-toggle top-language" onClick={() => changeLanguage(language === "en" ? "ar" : "en")}><Languages size={14} /> {language === "en" ? "العربية" : "English"}</button><span className="sync-status"><span className="status-dot" /> {shopifySync.isPending ? "Syncing Shopify" : shopifyCount ? "Shopify synced" : "Manual mode"}</span><div className="top-avatar" title="Shared team session">BN</div></div></header>
      <div className="content-wrap">{loadError && <div className="callout warning"><CircleAlert size={17} /><div><strong>Database unavailable</strong><p>{loadError.message}</p></div></div>}{actionError && <div className="callout warning"><CircleAlert size={17} /><div><strong>Action failed</strong><p>{actionError}</p></div></div>}{activeModule === "overview" && <Overview {...overviewProps} onSync={() => openDrawer()} />}{activeModule === "inventory" && <Inventory inventory={inventory} />}{activeModule === "orders" && <Orders orders={orders} openNewOrder={() => setModal("order")} />}{activeModule === "expenses" && <Expenses expenses={expenses} openNewExpense={() => setModal("expense")} />}{!["overview", "inventory", "orders", "expenses"].includes(activeModule) && <ModulePlaceholder module={activeModule} onAction={(module) => openDrawer(module)} />}</div>
    </main>
    {drawerOpen && <AppDrawer context={drawerContext} onClose={() => setDrawerOpen(false)} onSync={syncShopify} />}
    {modal && <EntryModal type={modal} onClose={() => setModal(null)} onSave={(entry) => void saveEntry(entry)} />}
  </div>;
}

function EntryModal({ type, onClose, onSave }: { type: "order" | "expense"; onClose: () => void; onSave: (entry: Order | Expense) => Promise<void> | void }) {
  const [name, setName] = useState(""); const [amount, setAmount] = useState(""); const [category, setCategory] = useState(type === "expense" ? "Operating" : "COD"); const [error, setError] = useState("");
  const submit = async () => { const numericAmount = Number(amount); if (!name.trim()) { setError(type === "order" ? "Add a customer name." : "Add a description."); return; } if (!Number.isFinite(numericAmount) || numericAmount <= 0) { setError("Enter a positive amount."); return; } if (type === "order") await onSave({ id: `BN-${String(Date.now()).slice(-5)}`, customer: name.trim(), product: productNames[0], amount: numericAmount, status: "Confirmed", payment: category, created: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) }); else await onSave({ id: `EXP-${String(Date.now()).slice(-4)}`, category, description: name.trim(), amount: numericAmount, status: "Manual entry", date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) }); };
  return <div className="modal-backdrop" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}><div className="modal-heading"><div><div className="eyebrow">Workspace entry</div><h2>{type === "order" ? "New order" : "Add expense"}</h2></div><button aria-label="Close entry form" className="icon-button" onClick={onClose}><X size={18} /></button></div><label>{type === "order" ? "Customer name" : "Description"}<input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder={type === "order" ? "e.g. Nour Hassan" : "e.g. packaging materials"} /></label><label>Amount (EGP)<input type="number" min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(""); }} placeholder="0" /></label><label>{type === "order" ? "Payment method" : "Category"}<select value={category} onChange={(e) => setCategory(e.target.value)}>{type === "order" ? <><option>COD</option><option>PREPAID</option></> : <><option>Operating</option><option>Shipping</option><option>Marketing</option><option>Payroll</option><option>Other</option></>}</select></label>{error && <div className="form-error">{error}</div>}<div className="modal-actions"><button className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary" onClick={submit}><Check size={15} /> Save entry</button></div></div></div>;
}

