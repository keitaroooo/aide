import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "../lib/api";
import { useAuth } from "../lib/auth";
import { AIDE_ROLE } from "../lib/principle";

export function LoginPage() {
  const { features, refresh } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const devAutoTried = useRef(false);

  const devLogin = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await client.devLogin("Dev User");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "login failed");
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  useEffect(() => {
    if (!features?.allowDevLogin || features.accessLogin) return;
    if (devAutoTried.current) return;
    devAutoTried.current = true;
    void devLogin();
  }, [features, devLogin]);

  async function accessLogin() {
    setBusy(true);
    setError(null);
    try {
      await client.accessLogin();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "login failed");
    } finally {
      setBusy(false);
    }
  }

  const accessOk = Boolean(features?.accessLogin);
  const devAuto = Boolean(features?.allowDevLogin && !accessOk);

  return (
    <div className="login-screen">
      <div className="login-panel card fade-in stack">
        <div className="brand-row">
          <img className="brand-mark brand-mark-lg" src="/icon.svg" alt="" width={42} height={42} />
          <h1>Aide</h1>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          {AIDE_ROLE}
        </p>

        {accessOk ? (
          <>
            <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
              メール認証済み
            </p>
            <button className="btn primary" disabled={busy} onClick={() => void accessLogin()}>
              {busy ? "…" : "続ける"}
            </button>
          </>
        ) : devAuto ? (
          busy && !error && (
            <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
              …
            </p>
          )
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
            本番は Access のメール認証のあと「続ける」
          </p>
        )}

        {error && (
          <>
            <p style={{ color: "var(--accent)" }}>{error}</p>
            {devAuto && (
              <button className="btn primary" disabled={busy} onClick={() => void devLogin()}>
                {busy ? "…" : "再試行"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}