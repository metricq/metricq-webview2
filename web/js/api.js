let pendingBackendRequests = 0;

function updateBackendPendingSpinner() {
  const spinner = document.getElementById("backendPendingSpinner");
  if (!spinner) return;
  spinner.classList.toggle("d-none", pendingBackendRequests <= 0);
}

export const SESSION_EXPIRED_EVENT = "metricq:session-expired";

export class SessionExpiredError extends Error {
  constructor() {
    super("Session expired");
    this.name = "SessionExpiredError";
  }
}

export async function apiFetch(path, options = {}) {
  pendingBackendRequests += 1;
  updateBackendPendingSpinner();
  try {
    // Behind an SSO proxy (e.g. Shibboleth) an expired session turns API calls
    // into a cross-origin redirect to the IdP, which fetch cannot follow. Use
    // manual redirect handling so that case is detectable.
    const resp = await fetch(path, { ...options, redirect: "manual" });
    if (resp.type === "opaqueredirect") {
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
      throw new SessionExpiredError();
    }
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(body.error || `HTTP ${resp.status}`);
    }
    return body;
  } finally {
    pendingBackendRequests = Math.max(0, pendingBackendRequests - 1);
    updateBackendPendingSpinner();
  }
}

let frontendConfigPromise = null;

export function fetchFrontendConfig() {
  if (!frontendConfigPromise) {
    frontendConfigPromise = apiFetch("api/config");
  }
  return frontendConfigPromise;
}
