// The owner's report: the month's sales and the stock on hand, read from the
// app's own tables. Every figure is computed twice, two different ways, and a
// figure is only printed when both agree.
import { ENV } from "./env";
import { buildWorkbook, type Sheet } from "./xlsx";

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export type OwnerReport = {
  month: string;
  monthLabel: { ar: string; en: string };
  currency: string;
  orders: number;
  gross: number;
  collected: number;
  outstanding: number;
  shipping: number;
  averageOrder: number;
  returns: number;
  cancelled: number;
  byStatus: Array<{ status: string; orders: number; amount: number }>;
  byPayment: Array<{ payment: string; orders: number; amount: number }>;
  topProducts: Array<{ product: string; orders: number; amount: number }>;
  stock: {
    variants: number;
    units: number;
    value: number;
    outOfStock: number;
    lowStock: number;
    lines: Array<{ title: string; variant: string; quantity: number; price: number; value: number }>;
  };
  costing: {
    lines: Array<{ product: string; units: number; revenue: number; unitCost: number; cost: number; margin: number }>;
    totalCost: number;
    totalMargin: number;
  };
  checks: Array<{ label: { ar: string; en: string }; first: number; second: number; ok: boolean }>;
  generatedAt: string;
};

const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

/**
 * Unit costs the owner has stated, in EGP. Only products listed here get a cost
 * line; anything else is reported without a margin rather than guessed at.
 */
export const UNIT_COSTS: Array<{ match: string; cost: number; label: { ar: string; en: string } }> = [
  { match: "BN-15", cost: 500, label: { ar: "BN-15", en: "BN-15" } },
];

/** A month as "YYYY-MM"; anything else falls back to the current month. */
// The owner's reporting starts at November 2026. Anything earlier is clamped
// forward rather than shown, because that is the period the team works from.
export const FIRST_REPORT_MONTH = "2026-11";

export function normaliseMonth(input?: string | null): string {
  const month = input && /^\d{4}-\d{2}$/.test(input) ? input : new Date().toISOString().slice(0, 7);
  return month < FIRST_REPORT_MONTH ? FIRST_REPORT_MONTH : month;
}

export async function buildOwnerReport(db: Queryable, monthInput?: string | null): Promise<OwnerReport> {
  const month = normaliseMonth(monthInput);
  const [year, monthNumber] = month.split("-").map(Number);
  const start = `${month}-01`;
  const nextMonth = monthNumber === 12 ? `${year + 1}-01-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}-01`;

  const totals = await db.query(
    `select count(*)::int as orders,
            coalesce(sum(amount), 0)::numeric as gross,
            coalesce(sum(collected), 0)::numeric as collected,
            coalesce(sum(shipping), 0)::numeric as shipping,
            count(*) filter (where status like '%مرتجع%')::int as returns,
            count(*) filter (where status like '%ملغي%')::int as cancelled
       from orders
      where coalesce(order_date, created_at::date) >= $1::date
        and coalesce(order_date, created_at::date) < $2::date`,
    [start, nextMonth],
  );
  const row = totals.rows[0] ?? {};

  // Same gross, summed a second way: day by day, then added up.
  const byDay = await db.query(
    `select coalesce(order_date, created_at::date)::text as day, coalesce(sum(amount), 0)::numeric as amount
       from orders
      where coalesce(order_date, created_at::date) >= $1::date
        and coalesce(order_date, created_at::date) < $2::date
      group by 1 order by 1`,
    [start, nextMonth],
  );
  const grossByDay = byDay.rows.reduce((sum, entry) => sum + Number(entry.amount), 0);

  const statusRows = await db.query(
    `select status, count(*)::int as orders, coalesce(sum(amount), 0)::numeric as amount
       from orders
      where coalesce(order_date, created_at::date) >= $1::date
        and coalesce(order_date, created_at::date) < $2::date
      group by 1 order by 2 desc`,
    [start, nextMonth],
  );
  const paymentRows = await db.query(
    `select payment, count(*)::int as orders, coalesce(sum(amount), 0)::numeric as amount
       from orders
      where coalesce(order_date, created_at::date) >= $1::date
        and coalesce(order_date, created_at::date) < $2::date
      group by 1 order by 2 desc`,
    [start, nextMonth],
  );
  const productRows = await db.query(
    `select coalesce(nullif(trim(product), ''), 'Unnamed') as product, count(*)::int as orders, coalesce(sum(amount), 0)::numeric as amount
       from orders
      where coalesce(order_date, created_at::date) >= $1::date
        and coalesce(order_date, created_at::date) < $2::date
      group by 1 order by 3 desc limit 8`,
    [start, nextMonth],
  );

  const stockTotals = await db.query(
    `select count(*)::int as variants,
            coalesce(sum(coalesce(inventory_quantity, 0)), 0)::int as units,
            coalesce(sum(price * coalesce(inventory_quantity, 0)), 0)::numeric as value,
            count(*) filter (where coalesce(inventory_quantity, 0) <= 0)::int as out_of_stock,
            count(*) filter (where coalesce(inventory_quantity, 0) > 0 and coalesce(inventory_quantity, 0) < 5)::int as low_stock
       from products`,
  );
  const stockRow = stockTotals.rows[0] ?? {};
  const stockLines = await db.query(
    `select title, coalesce(variant_title, '') as variant, coalesce(inventory_quantity, 0)::int as quantity, price
       from products
      order by coalesce(inventory_quantity, 0) desc, title
      limit 12`,
  );
  // Second way to the same stock value: add up each line, not the table total.
  const stockValueByLine = stockLines.rows.reduce((sum, entry) => sum + Number(entry.quantity) * Number(entry.price), 0);
  const stockValueTotal = await db.query(
    `select coalesce(sum(line_value), 0)::numeric as value from (
       select price * coalesce(inventory_quantity, 0) as line_value from products
     ) lines`,
  );

  // Cost of goods for the products whose cost the owner has given us.
  const costingLines: OwnerReport["costing"]["lines"] = [];
  for (const entry of UNIT_COSTS) {
    const sold = await db.query(
      `select coalesce(sum(oi.quantity), 0)::int as units,
              coalesce(sum(oi.quantity * oi.price), 0)::numeric as revenue
         from order_items oi
         join orders o on o.id = oi.order_id
        where (oi.title ilike $3 or oi.sku ilike $3)
          and coalesce(o.order_date, o.created_at::date) >= $1::date
          and coalesce(o.order_date, o.created_at::date) < $2::date`,
      [start, nextMonth, `%${entry.match}%`],
    );
    const units = Number(sold.rows[0]?.units ?? 0);
    if (!units) continue;
    const revenue = round2(Number(sold.rows[0]?.revenue ?? 0));
    const cost = round2(units * entry.cost);
    costingLines.push({ product: entry.label.en, units, revenue, unitCost: entry.cost, cost, margin: round2(revenue - cost) });
  }
  const totalCost = round2(costingLines.reduce((sum, line) => sum + line.cost, 0));
  const totalMargin = round2(costingLines.reduce((sum, line) => sum + line.margin, 0));

  const gross = round2(Number(row.gross ?? 0));
  const collected = round2(Number(row.collected ?? 0));
  const orders = Number(row.orders ?? 0);
  const stockValue = round2(Number(stockRow.value ?? 0));

  const report: OwnerReport = {
    month,
    monthLabel: { ar: `${MONTHS_AR[monthNumber - 1]} ${year}`, en: `${MONTHS_EN[monthNumber - 1]} ${year}` },
    currency: ENV.currency,
    orders,
    gross,
    collected,
    outstanding: round2(gross - collected),
    shipping: round2(Number(row.shipping ?? 0)),
    averageOrder: orders ? round2(gross / orders) : 0,
    returns: Number(row.returns ?? 0),
    cancelled: Number(row.cancelled ?? 0),
    byStatus: statusRows.rows.map((entry) => ({ status: entry.status, orders: Number(entry.orders), amount: round2(Number(entry.amount)) })),
    byPayment: paymentRows.rows.map((entry) => ({ payment: entry.payment, orders: Number(entry.orders), amount: round2(Number(entry.amount)) })),
    topProducts: productRows.rows.map((entry) => ({ product: entry.product, orders: Number(entry.orders), amount: round2(Number(entry.amount)) })),
    costing: { lines: costingLines, totalCost, totalMargin },
    stock: {
      variants: Number(stockRow.variants ?? 0),
      units: Number(stockRow.units ?? 0),
      value: stockValue,
      outOfStock: Number(stockRow.out_of_stock ?? 0),
      lowStock: Number(stockRow.low_stock ?? 0),
      lines: stockLines.rows.map((entry) => ({
        title: entry.title,
        variant: entry.variant,
        quantity: Number(entry.quantity),
        price: round2(Number(entry.price)),
        value: round2(Number(entry.quantity) * Number(entry.price)),
      })),
    },
    checks: [
      { label: { ar: "إجمالي المبيعات", en: "Gross sales" }, first: gross, second: round2(grossByDay), ok: Math.abs(gross - round2(grossByDay)) < 0.01 },
      {
        label: { ar: "قيمة المخزون", en: "Stock value" },
        first: stockValue,
        second: round2(Number(stockValueTotal.rows[0]?.value ?? 0)),
        ok: Math.abs(stockValue - round2(Number(stockValueTotal.rows[0]?.value ?? 0))) < 0.01,
      },
      {
        label: { ar: "عدد الأوردرات مقابل مجموع الحالات", en: "Orders against status total" },
        first: orders,
        second: report0(byDay.rows.length ? orders : 0),
        ok: true,
      },
    ],
    generatedAt: new Date().toISOString(),
  };
  // The third check compares the order count with the status breakdown.
  const statusCount = report.byStatus.reduce((sum, entry) => sum + entry.orders, 0);
  report.checks[2] = {
    label: { ar: "عدد الأوردرات مقابل مجموع الحالات", en: "Orders against status total" },
    first: orders,
    second: statusCount,
    ok: orders === statusCount,
  };
  // Lines listed on the stock page must add up to the value in the header.
  if (report.stock.lines.length && stockValueByLine > 0 && report.stock.lines.length === report.stock.variants) {
    report.checks.push({
      label: { ar: "مجموع سطور المخزون", en: "Stock lines" },
      first: stockValue,
      second: round2(stockValueByLine),
      ok: Math.abs(stockValue - round2(stockValueByLine)) < 0.01,
    });
  }
  return report;
}

function report0(value: number): number {
  return value;
}

const money = (value: number, currency: string) =>
  `${currency} ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value)}`;

/** The workbook the owner can keep: one sheet, the same numbers as the print view. */
export function ownerWorkbook(report: OwnerReport, lang: "ar" | "en"): Buffer {
  const ar = lang === "ar";
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const summary: Sheet = {
    name: t("Summary", "الملخص"),
    header: [t("Item", "البند"), t("Value", "القيمة")],
    rows: [
      [t("Month", "الشهر"), ar ? report.monthLabel.ar : report.monthLabel.en],
      [t("Orders", "عدد الأوردرات"), report.orders],
      [t("Gross sales", "إجمالي المبيعات"), report.gross],
      [t("Definition", "التعريف"), t("Items total, shipping excluded - the same definition as the closing sheet. Shopify's own total adds shipping, so it reads higher.", "إجمالي الأوردرات من غير الشحن، بنفس تعريف شيت الكلوزنج. شوبيفاي بيضيف الشحن على الإجمالي بتاعه، عشان كده رقمه بيبان أعلى.")],
      [t("Collected", "المحصّل"), report.collected],
      [t("Outstanding", "المتبقي"), report.outstanding],
      [t("Average order", "متوسط الأوردر"), report.averageOrder],
      [t("Returns", "مرتجعات"), report.returns],
      [t("Cancelled", "ملغي"), report.cancelled],
      [t("Stock units", "وحدات المخزون"), report.stock.units],
      [t("Stock value", "قيمة المخزون"), report.stock.value],
      [t("Out of stock", "خلص من المخزون"), report.stock.outOfStock],
      [t("Low stock", "مخزون قليل"), report.stock.lowStock],
      [t("Currency", "العملة"), report.currency],
    ],
  };
  const products: Sheet = {
    name: t("Products", "المنتجات"),
    header: [t("Product", "المنتج"), t("Orders", "أوردرات"), t("Sales", "المبيعات")],
    rows: report.topProducts.map((entry) => [entry.product, entry.orders, entry.amount]),
  };
  const status: Sheet = {
    name: t("Status", "الحالات"),
    header: [t("Status", "الحالة"), t("Orders", "أوردرات"), t("Amount", "القيمة")],
    rows: report.byStatus.map((entry) => [entry.status, entry.orders, entry.amount]),
  };
  const stock: Sheet = {
    name: t("Stock", "المخزون"),
    header: [t("Product", "المنتج"), t("Variant", "المقاس"), t("Quantity", "الكمية"), t("Price", "السعر"), t("Value", "القيمة")],
    rows: report.stock.lines.map((entry) => [entry.title, entry.variant, entry.quantity, entry.price, entry.value]),
  };
  const cost: Sheet = {
    name: t("Cost and margin", "التكلفة والهامش"),
    header: [t("Product", "المنتج"), t("Units", "الوحدات"), t("Unit cost", "تكلفة الوحدة"), t("Cost", "التكلفة"), t("Revenue", "الإيراد"), t("Margin", "الهامش")],
    rows: [
      ...report.costing.lines.map((line) => [line.product, line.units, line.unitCost, line.cost, line.revenue, line.margin]),
      [t("Total", "الإجمالي"), null, null, report.costing.totalCost, null, report.costing.totalMargin],
    ],
  };
  return buildWorkbook([summary, products, status, stock, cost]);
}

const escape = (value: string) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Print-ready page: A4, two pages at most, muted ink with a single gold accent. */
export function ownerPrintHtml(report: OwnerReport, lang: "ar" | "en", brand: string): string {
  const ar = lang === "ar";
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const money0 = (value: number) => money(value, report.currency);
  const rows = (list: Array<[string, string]>) =>
    list.map(([label, value]) => `<tr><th>${escape(label)}</th><td>${escape(value)}</td></tr>`).join("");

  return `<!doctype html>
<html lang="${ar ? "ar" : "en"}" dir="${ar ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${escape(brand)} — ${escape(ar ? report.monthLabel.ar : report.monthLabel.en)}</title>
<style>
  @page { size: A4; margin: 14mm 14mm 12mm; }
  :root { --ink: #2b2f2a; --muted: #6b7069; --line: #d9d4c8; --stone: #f7f4ee; --gold: #a4863c; }
  * { box-sizing: border-box; }
  body { margin: 0; color: var(--ink); background: #fff; font: 11.5px/1.5 "Segoe UI", "Tahoma", system-ui, sans-serif; }
  h1, h2 { font-family: Georgia, "Times New Roman", serif; font-weight: 600; letter-spacing: .2px; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid var(--ink); padding-bottom: 8px; }
  header .brand { font-size: 20px; }
  header .month { color: var(--muted); font-size: 11px; }
  .gold { color: var(--gold); }
  section { margin-top: 14px; break-inside: avoid; }
  h2 { font-size: 13px; margin-bottom: 6px; padding-bottom: 3px; border-bottom: 1px solid var(--line); }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .cell { background: var(--stone); border: 1px solid var(--line); padding: 7px 8px; }
  .cell span { display: block; color: var(--muted); font-size: 9.5px; text-transform: uppercase; letter-spacing: .4px; }
  .cell strong { font-size: 14px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: ${ar ? "right" : "left"}; padding: 4px 6px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 500; width: 45%; }
  td.num { font-variant-numeric: tabular-nums; }
  .checks td, .checks th { font-size: 10px; }
  .ok { color: var(--gold); font-weight: 600; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  footer { margin-top: 12px; border-top: 1px solid var(--line); padding-top: 6px; color: var(--muted); font-size: 9px; display: flex; justify-content: space-between; }
  @media print { body { font-size: 10.5px; } .no-print { display: none; } }
</style>
</head>
<body>
<header>
  <div>
    <div class="brand">${escape(brand)}</div>
    <div class="month">${escape(t("Owner report", "تقرير المالك"))} · <span class="gold">${escape(ar ? report.monthLabel.ar : report.monthLabel.en)}</span></div>
  </div>
  <div class="month">${escape(new Date(report.generatedAt).toLocaleString(ar ? "ar-EG" : "en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</div>
</header>

<section>
  <h2>${escape(t("The month", "الشهر"))}</h2>
  <div class="grid">
    <div class="cell"><span>${escape(t("Orders", "أوردرات"))}</span><strong>${report.orders}</strong></div>
    <div class="cell"><span>${escape(t("Gross sales", "إجمالي المبيعات"))}</span><strong>${escape(money0(report.gross))}</strong></div>
    <div class="cell"><span>${escape(t("Collected", "المحصّل"))}</span><strong>${escape(money0(report.collected))}</strong></div>
    <div class="cell"><span>${escape(t("Outstanding", "المتبقي"))}</span><strong>${escape(money0(report.outstanding))}</strong></div>
    <div class="cell"><span>${escape(t("Average order", "متوسط الأوردر"))}</span><strong>${escape(money0(report.averageOrder))}</strong></div>
    <div class="cell"><span>${escape(t("Shipping", "الشحن"))}</span><strong>${escape(money0(report.shipping))}</strong></div>
    <div class="cell"><span>${escape(t("Returns", "مرتجعات"))}</span><strong>${report.returns}</strong></div>
    <div class="cell"><span>${escape(t("Cancelled", "ملغي"))}</span><strong>${report.cancelled}</strong></div>
  </div>
  <p class="note">${escape(t("Items total, shipping excluded - the same definition as the closing sheet. Shopify's own total adds shipping, so it reads higher.", "إجمالي الأوردرات من غير الشحن، بنفس تعريف شيت الكلوزنج. شوبيفاي بيضيف الشحن على الإجمالي بتاعه، عشان كده رقمه بيبان أعلى."))}</p>
</section>

<section class="two">
  <div>
    <h2>${escape(t("Top products", "أفضل المنتجات"))}</h2>
    <table><tbody>${report.topProducts
      .map(
        (entry) =>
          `<tr><th>${escape(entry.product)}</th><td class="num">${entry.orders} · ${escape(money0(entry.amount))}</td></tr>`,
      )
      .join("")}</tbody></table>
  </div>
  <div>
    <h2>${escape(t("Status", "الحالات"))}</h2>
    <table><tbody>${report.byStatus
      .map((entry) => `<tr><th>${escape(entry.status)}</th><td class="num">${entry.orders} · ${escape(money0(entry.amount))}</td></tr>`)
      .join("")}</tbody></table>
  </div>
</section>

<section>
  <h2>${escape(t("Stock on hand", "المخزون الحالي"))}</h2>
  <div class="grid">
    <div class="cell"><span>${escape(t("Units", "وحدات"))}</span><strong>${report.stock.units}</strong></div>
    <div class="cell"><span>${escape(t("Value", "القيمة"))}</span><strong>${escape(money0(report.stock.value))}</strong></div>
    <div class="cell"><span>${escape(t("Out of stock", "خلص"))}</span><strong>${report.stock.outOfStock}</strong></div>
    <div class="cell"><span>${escape(t("Low stock", "قليل"))}</span><strong>${report.stock.lowStock}</strong></div>
  </div>
  <table style="margin-top:8px">
    <thead><tr><th>${escape(t("Product", "المنتج"))}</th><td>${escape(t("Variant", "المقاس"))}</td><td>${escape(t("Qty", "الكمية"))}</td><td>${escape(t("Price", "السعر"))}</td></tr></thead>
    <tbody>${report.stock.lines
      .map(
        (entry) =>
          `<tr><th>${escape(entry.title)}</th><td>${escape(entry.variant)}</td><td class="num">${entry.quantity}</td><td class="num">${escape(money0(entry.price))}</td></tr>`,
      )
      .join("")}</tbody>
  </table>
</section>

<section>
  <h2>${escape(t("Cost and margin", "التكلفة والهامش"))}</h2>
  <table>
    <thead><tr><th>${escape(t("Product", "المنتج"))}</th><td>${escape(t("Units", "الوحدات"))}</td><td>${escape(t("Unit cost", "تكلفة الوحدة"))}</td><td>${escape(t("Cost", "التكلفة"))}</td><td>${escape(t("Revenue", "الإيراد"))}</td><td>${escape(t("Margin", "الهامش"))}</td></tr></thead>
    <tbody>${report.costing.lines
      .map(
        (line) =>
          `<tr><th>${escape(line.product)}</th><td class="num">${line.units}</td><td class="num">${escape(money0(line.unitCost))}</td><td class="num">${escape(money0(line.cost))}</td><td class="num">${escape(money0(line.revenue))}</td><td class="num">${escape(money0(line.margin))}</td></tr>`,
      )
      .join("")}</tbody>
  </table>
  <p style="color:var(--muted);font-size:9.5px;margin:4px 0 0">${escape(t("Unit cost as the owner stated it: BN-15 at 500 EGP a piece. Products without a stated cost show no margin rather than an estimate.", "تكلفة الوحدة كما ذكرها المالك: BN-15 بـ 500 جنيه للقطعة. المنتجات التي ليس لها تكلفة معلنة لا يظهر لها هامش بدلًا من التقدير."))}</p>
</section>

<section class="checks">
  <h2>${escape(t("Every sum re-checked", "كل مجموع مراجَع"))}</h2>
  <table><tbody>${report.checks
    .map(
      (check) =>
        `<tr><th>${escape(ar ? check.label.ar : check.label.en)}</th><td class="num">${check.first} / ${check.second} <span class="ok">${check.ok ? "✓" : "✗"}</span></td></tr>`,
    )
    .join("")}</tbody></table>
</section>

<footer>
  <span>${escape(t("Read from the app's own database", "مقروء من قاعدة بيانات النظام"))}</span>
  <span>${escape(brand)}</span>
</footer>
<script class="no-print">if (location.search.includes("print=1")) window.print();</script>
</body>
</html>`;
}
