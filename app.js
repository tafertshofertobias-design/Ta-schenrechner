import { decryptInquiry, encryptInquiry, fingerprintPublicKeys, generateIdentity } from "./crypto-utils.mjs";

const app = document.querySelector("#app");
const config = window.APP_CONFIG ?? {};
const storageKey = "nahgut-session";
const state = {
  session: JSON.parse(localStorage.getItem(storageKey) || "null"),
  profile: null,
  products: [],
  orders: [],
  orderFingerprints: {},
  tab: "products",
  identity: null,
  keyFingerprint: "",
};

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function configured() {
  return Boolean(config.supabaseUrl && config.supabaseAnonKey);
}

async function request(path, { method = "GET", body, token, headers = {} } = {}) {
  const response = await fetch(`${config.supabaseUrl}${path}`, {
    method,
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${token || state.session?.access_token || config.supabaseAnonKey}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.msg || data?.message || data?.error_description || data?.error || "Die Anfrage ist fehlgeschlagen.";
    throw new Error(message);
  }
  return data;
}

function openIdentityStore() {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open("nahgut-schluessel", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("identities");
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(new Error("Der lokale Schlüsselspeicher ist nicht verfügbar."));
  });
}

async function readIdentity(userId) {
  const database = await openIdentityStore();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("identities", "readonly");
    const reading = transaction.objectStore("identities").get(userId);
    reading.onsuccess = () => resolve(reading.result || null);
    reading.onerror = () => reject(new Error("Der lokale Schlüssel konnte nicht gelesen werden."));
    transaction.oncomplete = () => database.close();
  });
}

async function saveIdentity(userId, identity) {
  const database = await openIdentityStore();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("identities", "readwrite");
    const saving = transaction.objectStore("identities").add(identity, userId);
    transaction.oncomplete = () => { database.close(); resolve(true); };
    transaction.onerror = () => {
      database.close();
      if (saving.error?.name === "ConstraintError") resolve(false);
      else reject(new Error("Der lokale Schlüssel konnte nicht gespeichert werden."));
    };
  });
}

async function loadPublicKey(userId) {
  const [key] = await request(`/rest/v1/member_keys?select=user_id,encryption_public_key,signing_public_key&user_id=eq.${encodeURIComponent(userId)}`);
  return key || null;
}

async function ensureIdentity(userId) {
  const [storedIdentity, publicKey] = await Promise.all([readIdentity(userId), loadPublicKey(userId)]);
  if (storedIdentity) {
    if (publicKey && (publicKey.encryption_public_key !== storedIdentity.encryptionPublicKey
      || publicKey.signing_public_key !== storedIdentity.signingPublicKey)) {
      return null;
    }
    if (!publicKey) await publishIdentity(userId, storedIdentity);
    return storedIdentity;
  }
  if (publicKey) return null;

  const generatedIdentity = await generateIdentity();
  const identity = await saveIdentity(userId, generatedIdentity)
    ? generatedIdentity
    : await readIdentity(userId);
  if (!identity) throw new Error("Der lokale Schlüssel konnte nicht gespeichert werden.");
  const currentPublicKey = await loadPublicKey(userId);
  if (currentPublicKey) {
    return currentPublicKey.encryption_public_key === identity.encryptionPublicKey
      && currentPublicKey.signing_public_key === identity.signingPublicKey
      ? identity
      : null;
  }
  try {
    await publishIdentity(userId, identity);
    return identity;
  } catch (error) {
    const conflictingKey = await loadPublicKey(userId);
    if (!conflictingKey) throw error;
    return conflictingKey.encryption_public_key === identity.encryptionPublicKey
      && conflictingKey.signing_public_key === identity.signingPublicKey ? identity : null;
  }
}

async function publishIdentity(userId, identity) {
  await request("/rest/v1/member_keys", {
    method: "POST",
    body: {
      user_id: userId,
      encryption_public_key: identity.encryptionPublicKey,
      signing_public_key: identity.signingPublicKey,
    },
    headers: { Prefer: "return=minimal" },
  });
}

async function loadProfile() {
  if (!state.session?.access_token) return;
  const [profile] = await request("/rest/v1/profiles?select=id,display_name,status,role&id=eq." + encodeURIComponent(state.session.user.id));
  state.profile = profile || null;
}

async function loadMarketplace() {
  if (!state.profile || state.profile.status !== "approved") return;
  state.products = await request("/rest/v1/products?select=*&active=eq.true&order=created_at.desc");
  if (state.profile.role === "admin") {
    state.orders = await request("/rest/v1/orders?select=*,profiles(display_name),products(id,name,created_by)&order=created_at.desc");
    state.orderFingerprints = Object.fromEntries(await Promise.all(state.orders.map(async (order) => [
      order.id,
      await fingerprintPublicKeys({
        encryptionPublicKey: order.sender_encryption_public_key,
        signingPublicKey: order.sender_signing_public_key,
      }),
    ])));
  }
}

function showError(message) {
  const target = document.querySelector("dialog[open] [data-error]") || document.querySelector("#auth-form [data-error]");
  if (target) {
    target.textContent = message;
    target.hidden = false;
  } else {
    window.alert(message);
  }
}

function money(value) {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value);
}

function memberStatusLabel(status) {
  return ({ pending: "Wird geprüft", approved: "Freigegeben", rejected: "Abgelehnt" })[status] || status;
}

function orderStatusLabel(status) {
  return ({ new: "Neu", contacted: "Kontaktiert", completed: "Abgeschlossen", cancelled: "Storniert" })[status] || status;
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function createInviteToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function renderSetup() {
  app.innerHTML = `
    <section class="welcome-layout">
      <div class="welcome-copy">
        <span class="eyebrow"><span class="eyebrow-dot"></span> DEIN PRIVATER MARKTPLATZ</span>
        <h1>Gute Dinge.<br /><em>Gute Leute.</em></h1>
        <p class="intro">Entdecke Produkte und Dienstleistungen aus deiner Gemeinschaft — persönlich ausgewählt und nur für freigeschaltete Mitglieder.</p>
        <div class="welcome-points">
          <div><span class="point-icon">01</span><span>Von Menschen aus deiner Nähe</span></div>
          <div><span class="point-icon">02</span><span>Preise klar auf einen Blick</span></div>
          <div><span class="point-icon">03</span><span>Anfragen direkt und unkompliziert</span></div>
        </div>
      </div>
      <section class="auth-card">
        <div class="auth-heading">
          <span class="eyebrow">WILLKOMMEN</span>
          <h2 id="auth-title">Schön, dass du da bist.</h2>
          <p id="auth-subtitle">Melde dich an oder beantrage deinen Zugang.</p>
        </div>
        <div class="auth-switch" role="tablist">
          <button class="switch-button is-active" data-mode="login" role="tab" aria-selected="true">Anmelden</button>
          <button class="switch-button" data-mode="signup" role="tab" aria-selected="false">Konto erstellen</button>
        </div>
        <form id="auth-form">
          <label class="field-label" for="display-name" id="name-label" hidden>Dein Name</label>
          <input id="display-name" name="name" autocomplete="name" placeholder="Vor- und Nachname" hidden />
          <label class="field-label" for="invite-code" id="invite-label" hidden>Einladungscode</label>
          <input id="invite-code" name="invite" autocomplete="off" placeholder="Einladungslink-Code" hidden />
          <label class="field-label" for="email">E-Mail-Adresse</label>
          <input id="email" name="email" type="email" autocomplete="email" placeholder="du@beispiel.de" required />
          <label class="field-label" for="password">Passwort</label>
          <input id="password" name="password" type="password" autocomplete="current-password" minlength="12" placeholder="Mindestens 12 Zeichen" required />
          <p class="form-error" data-error hidden></p>
          <button class="button button-primary button-wide" type="submit" id="submit-auth">Anmelden <span aria-hidden="true">→</span></button>
        </form>
        <p class="secure-note"><span aria-hidden="true">✳</span> Deine Anmeldung ist verschlüsselt und geschützt.</p>
      </section>
    </section>
    <p class="setup-notice" data-setup-notice></p>`;

  if (!configured()) {
    document.querySelector("[data-setup-notice]").textContent =
      "Zum Verbinden: Supabase-Projekt einrichten und URL sowie anon key in config.js eintragen. Anleitung: README.md";
  }
  bindAuth();
}

function bindAuth() {
  let mode = "login";
  const inviteFromUrl = new URL(location.href).searchParams.get("invite")?.trim();
  if (inviteFromUrl) {
    document.querySelector("#invite-code").value = inviteFromUrl;
    mode = "signup";
  }
  document.querySelectorAll("[data-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      mode = button.dataset.mode;
      const signup = mode === "signup";
      document.querySelectorAll("[data-mode]").forEach((tab) => {
        tab.classList.toggle("is-active", tab === button);
        tab.setAttribute("aria-selected", String(tab === button));
      });
      document.querySelector("#name-label").hidden = !signup;
      document.querySelector("#display-name").hidden = !signup;
      document.querySelector("#display-name").required = signup;
      document.querySelector("#invite-label").hidden = !signup;
      document.querySelector("#invite-code").hidden = !signup;
      document.querySelector("#invite-code").required = signup;
      document.querySelector("#password").autocomplete = signup ? "new-password" : "current-password";
      document.querySelector("#auth-title").textContent = signup ? "Werde Teil davon." : "Schön, dass du da bist.";
      document.querySelector("#auth-subtitle").textContent = signup
        ? "Dein Konto wird nach Prüfung persönlich freigeschaltet."
        : "Melde dich an oder beantrage deinen Zugang.";
      document.querySelector("#submit-auth").innerHTML = signup
        ? 'Zugang beantragen <span aria-hidden="true">→</span>'
        : 'Anmelden <span aria-hidden="true">→</span>';
      document.querySelector("[data-error]").hidden = true;
    });
  });
  if (mode === "signup") {
    document.querySelectorAll("[data-mode]").forEach((tab) => {
      const signup = tab.dataset.mode === "signup";
      tab.classList.toggle("is-active", signup);
      tab.setAttribute("aria-selected", String(signup));
    });
    document.querySelector("#name-label").hidden = false;
    document.querySelector("#display-name").hidden = false;
    document.querySelector("#display-name").required = true;
    document.querySelector("#invite-label").hidden = false;
    document.querySelector("#invite-code").hidden = false;
    document.querySelector("#invite-code").required = true;
    document.querySelector("#password").autocomplete = "new-password";
    document.querySelector("#auth-title").textContent = "Werde Teil davon.";
    document.querySelector("#auth-subtitle").textContent = "Dein Konto wird nach Prüfung persönlich freigeschaltet.";
    document.querySelector("#submit-auth").innerHTML = 'Zugang beantragen <span aria-hidden="true">→</span>';
  }
  document.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!configured()) return showError("Die Plattform ist noch nicht mit Supabase verbunden.");
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email")).trim();
    const password = String(form.get("password"));
    const invite = mode === "signup" ? String(form.get("invite")).trim() : "";
    if (mode === "signup" && !invite) return showError("Für die Registrierung benötigst du einen gültigen Einladungscode.");
    const button = document.querySelector("#submit-auth");
    button.disabled = true;
    try {
      const inviteHash = mode === "signup" ? await sha256(invite) : null;
      const result = await request(`/auth/v1/${mode === "signup" ? "signup" : "token?grant_type=password"}`, {
        method: "POST",
        body: mode === "signup"
          ? { email, password, data: { display_name: String(form.get("name")).trim(), invite_hash: inviteHash } }
          : { email, password },
      });
      if (mode === "signup") {
        if (result.access_token) {
          state.session = result;
          localStorage.setItem(storageKey, JSON.stringify(result));
          await loadProfile();
          render();
        } else {
          app.innerHTML = `<section class="status-card"><span class="status-icon">✓</span><h2>Fast geschafft.</h2><p>Bitte bestätige deine E-Mail. Danach wird dein Zugang vom Administrator geprüft und freigeschaltet.</p><button class="button button-secondary" data-back>Zur Anmeldung</button></section>`;
          document.querySelector("[data-back]").addEventListener("click", renderSetup);
        }
      } else {
        state.session = result;
        localStorage.setItem(storageKey, JSON.stringify(result));
        await loadProfile();
        await render();
      }
    } catch (error) {
      showError(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

function productCard(product) {
  const image = product.image_url
    ? `<img class="product-image" src="${escapeHtml(product.image_url)}" alt="" loading="lazy" />`
    : `<div class="product-image product-image-placeholder"><span>${escapeHtml(product.category || "nah")}</span></div>`;
  return `<article class="product-card">
    ${image}
    <div class="product-details">
      <span class="product-category">${escapeHtml(product.category || "Produkt")}</span>
      <h3>${escapeHtml(product.name)}</h3>
      <p>${escapeHtml(product.description || "")}</p>
      <div class="product-bottom"><strong>${money(product.price)}</strong>
        <button class="button button-small" data-order="${escapeHtml(product.id)}">Anfragen <span aria-hidden="true">↗</span></button>
      </div>
    </div>
  </article>`;
}

function renderPending() {
  const rejected = state.profile.status === "rejected";
  app.innerHTML = `<section class="status-card">
    <span class="status-icon ${rejected ? "" : "pending-icon"}">${rejected ? "×" : "⌛"}</span>
    <span class="eyebrow">${rejected ? "ZUGANG NICHT FREIGEGEBEN" : "ZUGANG WIRD GEPRÜFT"}</span>
    <h2>${rejected ? "Dein Zugang wurde nicht freigegeben." : `Danke für deine Anmeldung${state.profile?.display_name ? `, ${escapeHtml(state.profile.display_name.split(" ")[0])}` : ""}.`}</h2>
    <p>${rejected ? "Bitte wende dich an den Administrator, wenn du Fragen zu deiner Anfrage hast." : "Der Administrator prüft deine Anfrage. Sobald dein Konto freigeschaltet ist, kannst du den Marktplatz nutzen."}</p>
    <button class="button button-secondary" data-logout>Abmelden</button>
  </section>`;
  document.querySelector("[data-logout]").addEventListener("click", logout);
}

function renderMarketplace() {
  const admin = state.profile.role === "admin";
  app.innerHTML = `
    <section class="market-header">
      <div><span class="eyebrow"><span class="eyebrow-dot"></span> DEIN MARKTPLATZ</span>
        <h1>Hallo, ${escapeHtml(state.profile.display_name?.split(" ")[0] || "schön, dass du da bist")}.</h1>
        <p>Entdecke, was es Neues in deiner Gemeinschaft gibt.</p></div>
      <div class="market-actions">${admin ? '<button class="button button-secondary" data-admin-tab="members">Mitglieder verwalten</button><button class="button button-secondary" data-create-invite>Einladung erstellen</button>' : ""}
        <button class="icon-button" data-logout aria-label="Abmelden" title="Abmelden">↗</button></div>
    </section>
    <section class="key-notice"><strong>${state.identity ? "Ende-zu-Ende-Schlüssel aktiv" : "Privater Schlüssel auf diesem Gerät nicht vorhanden"}</strong>
      <p>${state.identity
        ? "Dein privater Schlüssel bleibt in diesem Browser. Wird der Browser-Speicher gelöscht oder das Gerät verloren, sind verschlüsselte Nachrichten nicht wiederherstellbar."
        : "Dieses Konto wurde auf einem anderen Gerät eingerichtet oder der lokale Schlüssel ging verloren. Nachrichten lassen sich hier nicht entschlüsseln und du kannst keine verschlüsselten Anfragen senden."}</p>
      ${state.keyFingerprint ? `<small>Dein Schlüssel-Fingerabdruck: <code>${escapeHtml(state.keyFingerprint.match(/.{1,4}/g).join(" "))}</code></small>` : ""}
    </section>
    <section class="qr-banner">
      <div class="qr-mark" aria-hidden="true"><span>▦</span></div>
      <div class="qr-copy"><span class="eyebrow">ZUGANG FÜR MITGLIEDER</span><h2>Teile den Marktplatz.</h2><p>Der QR-Code führt zur Anmeldung. Produkte sind nur nach persönlicher Freigabe sichtbar.</p></div>
      <button class="button button-light" data-qr>QR-Code anzeigen <span aria-hidden="true">↗</span></button>
    </section>
    <nav class="market-tabs" aria-label="Marktplatz">
      <button class="market-tab is-active" data-tab="products">Entdecken <span>${state.products.length}</span></button>
      ${admin ? '<button class="market-tab" data-tab="orders">Anfragen <span>' + state.orders.length + '</span></button>' : ""}
    </nav>
    <section class="market-content" id="market-content"></section>
    <dialog id="qr-dialog" class="dialog"><button class="dialog-close" data-close-dialog aria-label="Schließen">×</button><span class="eyebrow">TEILE DEN MARKTPLATZ</span><h2>Mit einem einzigen Scan.</h2><p>Der QR-Code öffnet die Anmeldeseite. Jeder neue Zugang muss von dir freigegeben werden.</p><img class="qr-image" alt="QR-Code zur Anmeldeseite" /><p class="qr-url"></p><small>Der QR-Code enthält nur den Link zur Anmeldung — keine Zugangsdaten.</small></dialog>
    <dialog id="members-dialog" class="dialog dialog-wide"><button class="dialog-close" data-close-dialog aria-label="Schließen">×</button><span class="eyebrow">ADMIN-BEREICH</span><h2>Mitglieder verwalten</h2><div id="members-list"></div></dialog>
    <dialog id="invite-dialog" class="dialog"><button class="dialog-close" data-close-dialog aria-label="Schließen">×</button><span class="eyebrow">EINMALIGE EINLADUNG</span><h2>Neues Mitglied einladen</h2><p>Dieser persönliche Link kann genau einmal verwendet werden und verfällt nach 7 Tagen.</p><input id="invite-url" readonly aria-label="Einladungslink" /><button class="button button-primary button-wide" data-copy-invite>Einladungslink kopieren</button></dialog>
    <dialog id="product-dialog" class="dialog"><button class="dialog-close" data-close-dialog aria-label="Schließen">×</button><span class="eyebrow">ANFRAGE SENDEN</span><h2 id="order-title"></h2><p>Die Nachricht wird vor dem Senden auf deinem Gerät verschlüsselt.</p><p class="key-fingerprint" id="provider-fingerprint"></p><form id="order-form"><label class="field-label" for="order-message">Nachricht an den Anbieter</label><textarea id="order-message" rows="4" placeholder="Stell dich kurz vor oder frag nach Details …" required></textarea><label class="fingerprint-check"><input id="verify-provider-key" type="checkbox" required /> Ich habe den Fingerabdruck des Anbieters über einen unabhängigen Weg überprüft.</label><p class="form-error" data-error hidden></p><button class="button button-primary button-wide" type="submit">Verschlüsselt anfragen <span aria-hidden="true">→</span></button></form></dialog>
    <div class="toast" role="status" aria-live="polite"></div>`;
  bindMarketplace();
  renderTab();
}

function renderTab() {
  const content = document.querySelector("#market-content");
  if (state.tab === "orders") {
    content.innerHTML = `<div class="section-heading"><div><span class="eyebrow">DEINE ÜBERSICHT</span><h2>Eingegangene Anfragen</h2></div></div>
      ${state.orders.length ? `<div class="orders-list">${state.orders.map((order) => `<article class="order-row"><div><h3>${escapeHtml(order.products?.name || "Produkt")}</h3><p>${escapeHtml(order.profiles?.display_name || "Mitglied")}</p><p data-order-message="${escapeHtml(order.id)}">Nachricht verschlüsselt.</p><small>Fingerabdruck des Absenders (extern abgleichen): ${escapeHtml(state.orderFingerprints[order.id].match(/.{1,4}/g).join(" "))}</small><label class="fingerprint-check"><input type="checkbox" data-verify-sender="${escapeHtml(order.id)}" /> Ich habe diesen Fingerabdruck unabhängig überprüft.</label>${state.identity ? `<button class="button button-small" data-decrypt-order="${escapeHtml(order.id)}" disabled>Nachricht entschlüsseln</button>` : ""}<small data-order-fingerprint="${escapeHtml(order.id)}"></small></div><div class="order-meta"><strong>${money(order.price_at_request)}</strong><span class="order-status">${escapeHtml(orderStatusLabel(order.status))}</span></div></article>`).join("")}</div>` : '<p class="empty-state">Noch keine Anfragen.</p>'}`;
    document.querySelectorAll("[data-verify-sender]").forEach((checkbox) => {
      checkbox.addEventListener("change", () => {
        const decryptButton = document.querySelector(`[data-decrypt-order="${CSS.escape(checkbox.dataset.verifySender)}"]`);
        if (decryptButton) decryptButton.disabled = !checkbox.checked;
      });
    });
    document.querySelectorAll("[data-decrypt-order]").forEach((button) => {
      button.addEventListener("click", () => decryptOrder(button.dataset.decryptOrder, button));
    });
    return;
  }
  content.innerHTML = `<div class="section-heading"><div><span class="eyebrow">AUS DEINER GEMEINSCHAFT</span><h2>Entdecke etwas Gutes.</h2></div>
    ${state.profile.role === "admin" ? '<button class="button button-primary" data-add-product>+ Produkt hinzufügen</button>' : ""}</div>
    ${state.products.length ? `<div class="product-grid">${state.products.map(productCard).join("")}</div>` : '<p class="empty-state">Noch sind keine Produkte eingetragen. Schau bald wieder vorbei.</p>'}`;
  document.querySelectorAll("[data-order]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await openOrder(button.dataset.order);
    } catch (error) {
      showError(error.message);
    }
  }));
  document.querySelector("[data-add-product]")?.addEventListener("click", addProduct);
}

async function decryptOrder(orderId, button) {
  const order = state.orders.find((item) => item.id === orderId);
  const verification = document.querySelector(`[data-verify-sender="${CSS.escape(orderId)}"]`);
  if (!order || !state.identity || !verification?.checked) return;
  button.disabled = true;
  try {
    const context = `${order.product_id}:${order.user_id}:${state.profile.id}`;
    const plaintext = await decryptInquiry(order, state.identity, context);
    document.querySelector(`[data-order-message="${CSS.escape(orderId)}"]`).textContent = plaintext;
    const fingerprint = await fingerprintPublicKeys({
      encryptionPublicKey: order.sender_encryption_public_key,
      signingPublicKey: order.sender_signing_public_key,
    });
    document.querySelector(`[data-order-fingerprint="${CSS.escape(orderId)}"]`).textContent =
      `Signatur geprüft. Fingerabdruck des Absenders (extern abgleichen): ${fingerprint.match(/.{1,4}/g).join(" ")}`;
    button.remove();
  } catch (error) {
    document.querySelector(`[data-order-message="${CSS.escape(orderId)}"]`).textContent =
      "Nachricht konnte nicht authentifiziert oder entschlüsselt werden.";
    button.disabled = false;
    toast(error.message);
  }
}

function bindMarketplace() {
  document.querySelector("[data-logout]").addEventListener("click", logout);
  document.querySelector("[data-qr]").addEventListener("click", () => {
    const dialog = document.querySelector("#qr-dialog");
    const url = `${location.origin}${location.pathname}`;
    const image = document.querySelector(".qr-image");
    image.src = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(url)}`;
    image.onerror = () => showError("Der QR-Code konnte nicht geladen werden.");
    document.querySelector(".qr-url").textContent = url;
    dialog.showModal();
  });
  document.querySelector("[data-admin-tab]")?.addEventListener("click", showMembers);
  document.querySelector("[data-create-invite]")?.addEventListener("click", createInvite);
  document.querySelectorAll("[data-close-dialog]").forEach((button) =>
    button.addEventListener("click", () => button.closest("dialog").close()));
  document.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => {
    state.tab = button.dataset.tab;
    document.querySelectorAll("[data-tab]").forEach((tab) => tab.classList.toggle("is-active", tab === button));
    renderTab();
  }));
}

async function openOrder(id) {
  const product = state.products.find((item) => item.id === id);
  if (!product) return;
  if (!state.identity) return showError("Auf diesem Gerät ist kein privater Schlüssel vorhanden. Ohne ihn sind verschlüsselte Anfragen nicht möglich.");
  let recipientKey;
  try {
    recipientKey = await loadPublicKey(product.created_by);
  } catch (error) {
    return showError(error.message);
  }
  if (!recipientKey) return showError("Der Anbieter hat noch keinen Verschlüsselungsschlüssel eingerichtet.");
  const dialog = document.querySelector("#product-dialog");
  document.querySelector("#order-title").textContent = `Anfrage für ${product.name}`;
  const providerFingerprint = await fingerprintPublicKeys({
    encryptionPublicKey: recipientKey.encryption_public_key,
    signingPublicKey: recipientKey.signing_public_key,
  });
  document.querySelector("#provider-fingerprint").textContent =
    `Fingerabdruck des Anbieters: ${providerFingerprint.match(/.{1,4}/g).join(" ")}`;
  document.querySelector("#order-form").reset();
  document.querySelector("#order-form [data-error]").hidden = true;
  document.querySelector("#verify-provider-key").checked = false;
  const form = document.querySelector("#order-form");
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const message = document.querySelector("#order-message").value.trim();
      if (!message) throw new Error("Bitte gib eine Nachricht ein.");
      const context = `${product.id}:${state.profile.id}:${product.created_by}`;
      const encrypted = await encryptInquiry(message, state.identity, recipientKey.encryption_public_key, context);
      await request("/rest/v1/orders", {
        method: "POST",
        body: {
          product_id: product.id,
          user_id: state.profile.id,
          ...encrypted,
        },
        headers: { Prefer: "return=minimal" },
      });
      dialog.close();
      form.reset();
      toast("Deine Anfrage wurde gesendet.");
    } catch (error) {
      showError(error.message);
    } finally {
      button.disabled = false;
    }
  };
  dialog.showModal();
}

async function addProduct() {
  const name = window.prompt("Produktname");
  if (!name?.trim()) return;
  const priceText = window.prompt("Preis in Euro (z. B. 12,50)");
  const price = Number(String(priceText).replace(",", "."));
  if (!Number.isFinite(price) || price < 0) return toast("Bitte einen gültigen Preis eingeben.");
  const category = window.prompt("Kategorie (z. B. Handgemacht, Lebensmittel, Dienstleistung)") || "Produkt";
  const description = window.prompt("Kurze Beschreibung") || "";
  try {
    await request("/rest/v1/products", {
      method: "POST",
      body: { name: name.trim(), price, category: category.trim(), description: description.trim(), created_by: state.profile.id },
    });
    state.products = await request("/rest/v1/products?select=*&active=eq.true&order=created_at.desc");
    renderTab();
    toast("Produkt wurde hinzugefügt.");
  } catch (error) {
    toast(error.message);
  }
}

async function createInvite() {
  const token = createInviteToken();
  const tokenHash = await sha256(token);
  try {
    await request("/rest/v1/invitations", {
      method: "POST",
      body: {
        token_hash: tokenHash,
        created_by: state.profile.id,
        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      },
      headers: { Prefer: "return=minimal" },
    });
    const url = `${location.origin}${location.pathname}?invite=${encodeURIComponent(token)}`;
    const dialog = document.querySelector("#invite-dialog");
    const input = document.querySelector("#invite-url");
    input.value = url;
    dialog.showModal();
    document.querySelector("[data-copy-invite]").onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast("Einladungslink wurde kopiert.");
      } catch {
        input.select();
        document.execCommand("copy");
        toast("Einladungslink wurde kopiert.");
      }
    };
  } catch (error) {
    toast(error.message);
  }
}

async function showMembers() {
  const dialog = document.querySelector("#members-dialog");
  const list = document.querySelector("#members-list");
  list.innerHTML = '<p class="empty-state">Mitglieder werden geladen …</p>';
  dialog.showModal();
  try {
    const members = await request("/rest/v1/profiles?select=id,display_name,status,created_at&role=eq.member&order=created_at.desc");
    list.innerHTML = members.length ? `<div class="members-list">${members.map((member) => `<article class="member-row"><div><strong>${escapeHtml(member.display_name || "Ohne Namen")}</strong><span>${escapeHtml(memberStatusLabel(member.status))}</span></div>${member.status === "pending" ? `<button class="button button-small" data-approve="${escapeHtml(member.id)}">Freigeben</button>` : ""}</article>`).join("")}</div>` : '<p class="empty-state">Noch keine Mitglieder registriert.</p>';
    list.querySelectorAll("[data-approve]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(button.dataset.approve)}`, {
          method: "PATCH", body: { status: "approved" }, headers: { Prefer: "return=minimal" },
        });
        showMembers();
      } catch (error) {
        toast(error.message);
      }
    }));
  } catch (error) {
    list.innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
  }
}

function toast(message) {
  const element = document.querySelector(".toast");
  if (!element) return;
  element.textContent = message;
  element.classList.add("is-visible");
  window.setTimeout(() => element.classList.remove("is-visible"), 3200);
}

async function logout() {
  try {
    if (state.session?.access_token && configured()) {
      await request("/auth/v1/logout", { method: "POST" });
    }
  } catch (error) {
    console.error("Abmeldung bei Supabase fehlgeschlagen:", error);
  }
  localStorage.removeItem(storageKey);
  state.session = null;
  state.profile = null;
  state.products = [];
  state.orders = [];
  state.orderFingerprints = {};
  state.identity = null;
  state.keyFingerprint = "";
  state.tab = "products";
  renderSetup();
}

async function render() {
  if (!configured()) return renderSetup();
  if (!state.session?.access_token) return renderSetup();
  try {
    await loadProfile();
    if (!state.profile) {
      localStorage.removeItem(storageKey);
      state.session = null;
      return renderSetup();
    }
    if (state.profile.status !== "approved") return renderPending();
    state.identity = await ensureIdentity(state.profile.id);
    const ownPublicKey = await loadPublicKey(state.profile.id);
    state.keyFingerprint = ownPublicKey
      ? await fingerprintPublicKeys({
        encryptionPublicKey: ownPublicKey.encryption_public_key,
        signingPublicKey: ownPublicKey.signing_public_key,
      })
      : "";
    await loadMarketplace();
    renderMarketplace();
  } catch (error) {
    if (error.message.toLowerCase().includes("jwt") || error.message.toLowerCase().includes("token")) {
      localStorage.removeItem(storageKey);
      state.session = null;
      return renderSetup();
    }
    app.innerHTML = `<section class="status-card"><span class="eyebrow">VERBINDUNG</span><h2>Der Marktplatz ist gerade nicht erreichbar.</h2><p>${escapeHtml(error.message)}</p><button class="button button-secondary" data-retry>Erneut versuchen</button></section>`;
    document.querySelector("[data-retry]").addEventListener("click", render);
  }
}

render();
