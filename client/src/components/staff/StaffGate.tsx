import { FormEvent, useEffect, useState } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { isOAuthConfigured, loginWithLocalPasscode, startLogin } from "@/const";

type LocalStatus = {
  oauthConfigured: boolean;
  needsSetup: boolean;
};

export default function StaffGate({
  onSignedIn,
}: {
  onSignedIn: () => Promise<void>;
}) {
  const oauthReady = isOAuthConfigured();
  const [localStatus, setLocalStatus] = useState<LocalStatus | null>(null);
  const [passcode, setPasscode] = useState("");
  const [confirmPasscode, setConfirmPasscode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (oauthReady) return;
    let cancelled = false;
    fetch("/api/oauth/local-status", { credentials: "include" })
      .then(res => (res.ok ? res.json() : null))
      .then((data: LocalStatus | null) => {
        if (!cancelled && data) setLocalStatus(data);
      })
      .catch(() => {
        if (!cancelled) {
          setLocalStatus({ oauthConfigured: false, needsSetup: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [oauthReady]);

  async function handlePasscodeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const trimmed = passcode.trim();
    if (trimmed.length < 6) {
      setError("Use at least 6 characters for the staff passcode.");
      return;
    }
    if (localStatus?.needsSetup && trimmed !== confirmPasscode.trim()) {
      setError("Passcodes do not match.");
      return;
    }

    setSubmitting(true);
    try {
      await loginWithLocalPasscode(trimmed);
      setPasscode("");
      setConfirmPasscode("");
      await onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="gate-page">
      <div className="gate-card">
        <div className="gate-icon">
          <LockKeyhole />
        </div>
        <div className="eyebrow">COLLEGE STAFF WORKSPACE</div>
        <h1>
          Campus work,
          <br />
          <span>kept in motion.</span>
        </h1>
        {oauthReady ? (
          <>
            <p>
              Sign in with the email address authorized by your college
              manager.
            </p>
            <button
              className="button button-primary"
              onClick={() => startLogin()}
            >
              Sign in <ArrowRight size={15} />
            </button>
          </>
        ) : (
          <>
            <p>
              {localStatus?.needsSetup
                ? "Set a staff passcode (at least 6 characters) to initialize workspace access."
                : "Enter the staff passcode to access the college operations workspace."}
            </p>
            <form
              className="update-form gate-passcode-form"
              onSubmit={handlePasscodeSubmit}
            >
              <label>
                {localStatus?.needsSetup
                  ? "Create staff passcode"
                  : "Staff passcode"}
                <input
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  autoComplete={
                    localStatus?.needsSetup
                      ? "new-password"
                      : "current-password"
                  }
                  placeholder="Enter at least 6 characters"
                  value={passcode}
                  onChange={e => setPasscode(e.target.value)}
                />
              </label>
              {localStatus?.needsSetup && (
                <label>
                  Confirm passcode
                  <input
                    type="password"
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="Re-enter passcode"
                    value={confirmPasscode}
                    onChange={e => setConfirmPasscode(e.target.value)}
                  />
                </label>
              )}
              {error && (
                <div className="inline-error" role="alert">
                  {error}
                </div>
              )}
              <button
                type="submit"
                className="button button-primary update-submit"
                disabled={submitting}
              >
                {submitting
                  ? "Signing in…"
                  : localStatus?.needsSetup
                    ? "Save passcode & sign in"
                    : "Sign in"}
                <ArrowRight size={15} />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
