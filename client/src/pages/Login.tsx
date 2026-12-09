import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { brand, brandUpper } from "@/brand";
import { initLanguage, t } from "@/lib/i18n";

export default function Login() {
  initLanguage();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const utils = trpc.useUtils();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
        credentials: "same-origin",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? t("Login failed."));
        return;
      }
      await utils.auth.me.invalidate();
      window.location.assign("/");
    } catch {
      setError(t("Could not reach the server. Check the connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen" dir="rtl">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-lockup">
          <div className="brand-rule" />
          <div>
            <span className="brand-name">{brandUpper}</span>
            <span className="brand-sub">{brand.subtitle.toUpperCase()}</span>
          </div>
        </div>
        <h1>{t("Team sign in")}</h1>
        <p>{t("One password for the whole team. Everyone signed in sees every order, expense, and message in the workspace.")}</p>
        <label>
          {t("Team password")}
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setError("");
            }}
          />
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="button button-primary" type="submit" disabled={busy || !password}>
          {busy ? t("Checking…") : t("Sign in")}
        </button>
        <div className="login-note">
          {t("This workspace keeps no record of who entered what. Change the password whenever someone leaves the team.")}
        </div>
      </form>
    </div>
  );
}
