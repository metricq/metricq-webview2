let pendingBackendRequests = 0;

function updateBackendPendingSpinner() {
  const spinner = document.getElementById("backendPendingSpinner");
  if (!spinner) return;
  spinner.classList.toggle("d-none", pendingBackendRequests <= 0);
}

function showSessionExpiredBanner() {
  if (document.getElementById("sessionExpiredBanner")) return;
  const banner = document.createElement("div");
  banner.id = "sessionExpiredBanner";
  banner.className =
    "alert alert-warning d-flex align-items-center justify-content-center gap-3 shadow-sm position-fixed top-0 start-0 end-0 m-0 rounded-0 py-2";
  banner.style.zIndex = "2000";
  banner.setAttribute("role", "alert");
  const text = document.createElement("span");
  text.textContent =
    "Ihre Sitzung ist abgelaufen. Bitte Seite neu laden und erneut anmelden (die aktuelle Ansicht bleibt erhalten).";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-sm btn-primary";
  btn.textContent = "Neu laden";
  btn.addEventListener("click", () => window.location.reload());
  banner.append(text, btn);
  document.body.appendChild(banner);
}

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
      showSessionExpiredBanner();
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
