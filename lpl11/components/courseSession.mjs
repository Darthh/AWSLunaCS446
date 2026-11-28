const sessionKey = "luna.cs446.terminal.session";
const pendingKey = "luna.cs446.terminal.login";
const callbackUrl = () => new URL("/dashboard/cs446", window.location.origin).href;
const apiRoot = "/api/cs446";

function read(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

async function config() {
  const response = await fetch(apiRoot, { cache: "no-store" });
  if (!response.ok) throw new Error("Cognito configuration is unavailable.");
  return response.json();
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export async function restoreCourseSession() {
  const query = new URLSearchParams(location.search);
  if (location.pathname !== "/dashboard/cs446" || (!query.has("code") && !query.has("error"))) {
    const previous = read(sessionKey);
    return previous?.expires > Date.now() ? previous : null;
  }
  const pending = read(pendingKey);
  sessionStorage.removeItem(pendingKey);
  history.replaceState(null, "", callbackUrl());
  if (query.has("error") || !pending || pending.state !== query.get("state") ||
      Date.now() - pending.started > 900_000) throw new Error("Sign-in expired or was canceled.");
  const { cognitoHost, clientId } = await config();
  const response = await fetch(new URL("/oauth2/token", cognitoHost), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: clientId, redirect_uri: callbackUrl(),
      code: query.get("code"), code_verifier: pending.verifier,
    }),
  });
  const tokens = await response.json();
  if (!response.ok || !tokens.access_token) throw new Error("Cognito could not complete sign-in.");
  const session = { token: tokens.access_token, expires: Date.now() + Number(tokens.expires_in) * 1000 };
  sessionStorage.setItem(sessionKey, JSON.stringify(session));
  return session;
}

export async function signInToCourse() {
  const { cognitoHost, clientId } = await config();
  const verifier = random();
  const state = random();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  sessionStorage.setItem(pendingKey, JSON.stringify({ verifier, state, started: Date.now() }));
  const url = new URL("/oauth2/authorize", cognitoHost);
  url.search = new URLSearchParams({
    client_id: clientId, response_type: "code", redirect_uri: callbackUrl(), scope: "openid email",
    code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: "S256", state,
  });
  location.assign(url);
}

export function clearCourseSession() {
  sessionStorage.removeItem(sessionKey);
  sessionStorage.removeItem(pendingKey);
}

export async function signOutOfCourse() {
  clearCourseSession();
  const { cognitoHost, clientId } = await config();
  const url = new URL("/logout", cognitoHost);
  url.search = new URLSearchParams({ client_id: clientId, logout_uri: callbackUrl() });
  location.assign(url);
}

export async function fetchCourse(path, token, { method = "GET", body, signal } = {}) {
  const response = await fetch(`${apiRoot}/${path}`, {
    method, signal, cache: "no-store",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (response.ok) return payload;
  const error = new Error(payload.error || "The filings workspace could not complete that request.");
  error.status = response.status;
  throw error;
}
