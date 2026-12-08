import { OAUTH_STATE_COOKIE, encodeOAuthState } from "@shared/const";
import { setAuthToken } from "./lib/authMemory";

export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

export function isOAuthConfigured(): boolean {
  return Boolean(
    window.__MANUS_CONFIG__?.oauthPortalUrl &&
      window.__MANUS_CONFIG__?.projectId
  );
}

// Start the Manus OAuth login. Call this from an event handler or effect at the
// moment you want to navigate, e.g. `onClick={() => startLogin()}`.
export const startLogin = () => {
  const oauthPortalUrl = window.__MANUS_CONFIG__?.oauthPortalUrl;
  const appId = window.__MANUS_CONFIG__?.projectId;
  if (!oauthPortalUrl || !appId) {
    throw new Error("Manus login is not configured");
  }
  const redirectUri = `${window.location.origin}/api/oauth/callback`;

  const nonce = crypto.randomUUID();
  document.cookie = `${OAUTH_STATE_COOKIE}=${nonce}; Path=/; Max-Age=600; SameSite=None; Secure`;
  const state = encodeOAuthState({ redirectUri, nonce });

  const url = new URL(`${oauthPortalUrl}/app-auth`);
  url.searchParams.set("appId", appId);
  url.searchParams.set("redirectUri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("responseType", "code");

  window.location.href = url.toString();
};

export async function loginWithLocalPasscode(passcode: string): Promise<void> {
  const res = await fetch("/api/oauth/demo-login", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: JSON.stringify({ passcode }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || "Sign in failed.");
  }
  if (payload.token) {
    setAuthToken(payload.token);
  }
}
