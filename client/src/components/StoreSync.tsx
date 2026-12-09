import { useState } from "react";
import { CircleAlert, RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { ago, t } from "@/lib/i18n";

const when = (iso?: string | Date | null) => {
  if (!iso) return t("never");
  const date = new Date(iso);
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return ago(minutes);
  return date.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

/**
 * Where the orders and stock on screen came from, and when they last landed.
 * Shopify is the source of truth; the app-owned columns are the team's.
 */
export function StoreSync({ compact = false }: { compact?: boolean }) {
  const utils = trpc.useUtils();
  const status = trpc.shopify.status.useQuery(undefined, { refetchInterval: 60000 });
  const runSync = trpc.shopify.sync.useMutation();
  const [error, setError] = useState("");

  const rows = status.data?.rows ?? [];
  const lastFull = rows.find((row) => row.key === "shopify");
  const lastHook = rows.find((row) => row.key === "shopify.webhook");
  const hooks = rows.find((row) => row.key === "shopify.webhooks");
  const identity = rows.find((row) => row.key === "shopify.identity");

  const sync = async () => {
    setError("");
    try {
      await runSync.mutateAsync();
      await Promise.all([utils.shopify.status.invalidate(), utils.orders.list.invalidate(), utils.catalog.list.invalidate()]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Sync failed."));
    }
  };

  const syncButton = (
    <button className="button button-secondary" onClick={() => void sync()} disabled={runSync.isPending}>
      <RefreshCw size={15} /> {runSync.isPending ? t("Syncing…") : t("Sync store now")}
    </button>
  );

  if (compact) {
    return (
      <div className="panel" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "10px 14px" }}>
        <div className="eyebrow" style={{ margin: 0 }}>
          Shopify · {status.data?.orderCount ?? 0} {t("store orders")} · {status.data?.productCount ?? 0} {t("variants")}
          {lastFull?.lastRunAt ? ` · ${t("full sync")} ${when(lastFull.lastRunAt)}` : ""}
          {lastHook?.lastRunAt ? ` · ${t("live update")} ${when(lastHook.lastRunAt)}` : ""}
        </div>
        {syncButton}
        {error && <span className="muted">{error}</span>}
      </div>
    );
  }

  return (
    <article className="panel">
      <div className="eyebrow">{t("Where the numbers come from")}</div>
      <h2>{t("Shopify sync")}</h2>
      {error && <div className="callout warning"><CircleAlert size={17} /><div><strong>{t("Sync failed")}</strong><p>{error}</p></div></div>}
      <div className="table-scroll">
        <table>
          <tbody>
            <tr><th>{t("Store")}</th><td>{identity?.note ?? t("Not checked yet")}</td></tr>
            <tr><th>{t("Last full sync")}</th><td>{when(lastFull?.lastRunAt)} · {lastFull?.lastStatus ?? "—"} · {lastFull?.note ?? ""}</td></tr>
            <tr><th>{t("Last live update")}</th><td>{when(lastHook?.lastRunAt)} · {lastHook?.note ?? t("no webhook has arrived yet")}</td></tr>
            <tr><th>{t("Webhooks")}</th><td>{hooks?.note ?? t("not registered yet")}</td></tr>
            <tr><th>{t("Store orders in the app")}</th><td>{status.data?.orderCount ?? 0}</td></tr>
            <tr><th>{t("Products with stock")}</th><td>{status.data?.stocked ?? 0} {t("of")} {status.data?.productCount ?? 0} {t("variants")}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="muted">{t("Orders, prices and stock are read from Shopify. Batch, courier and collected figures are the team's own and are never overwritten by a sync.")}</p>
      {syncButton}
    </article>
  );
}
