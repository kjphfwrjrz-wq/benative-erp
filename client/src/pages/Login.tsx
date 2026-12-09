import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { brand, brandUpper } from "@/brand";

export default function Login() {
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
        setError(payload.error ?? "Login failed.");
        return;
      }
      await utils.auth.me.invalidate();
      window.location.assign("/");
    } catch {
      setError("Could not reach the server. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-lockup">
          <div className="brand-rule" />
          <div>
            <span className="brand-name">{brandUpper}</span>
            <span className="brand-sub">{brand.subtitle.toUpperCase()}</span>
          </div>
        </div>
        <h1>Team sign in</h1>
        <p>One password for the whole team. Everyone signed in sees every order, expense, and message in the workspace.</p>
        <label>
          Team password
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
          {busy ? "Checking…" : "Sign in"}
        </button>
        <div className="login-note">
          This workspace keeps no record of who entered what. Change the password whenever someone leaves the team.
        </div>
      </form>
    </div>
  );
}
