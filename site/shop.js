// Made by Sahara: connects the storefront to the shop database (Supabase).
// Two jobs, both through Supabase's REST API with plain fetch (no library):
//   1. Ask which soaps are sold out, and mark them on the page (switched off for now).
//   2. Send the cart as an order request (the database function place_order).
// If shop-config.js is empty or the database can't be reached, the site keeps
// working the old way: copy the message and send it on Instagram.

(() => {
  const config = window.SAHARA_SHOP || {};
  const ready = Boolean(config.url && config.key);
  if (!ready) return;

  const base = config.url.replace(/\/+$/, "");
  const headers = {
    apikey: config.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  // Older "anon" keys are JWTs and also go in the Authorization header.
  if (config.key.startsWith("eyJ")) headers.Authorization = `Bearer ${config.key}`;

  // Calls a database function, e.g. rpc("place_order", {...}).
  async function rpc(name, body, timeoutMs = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body || {}),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const error = new Error(data?.message || `Request failed (${response.status})`);
        error.fromDatabase = Boolean(data?.message);
        throw error;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 1. Sold-out soaps ---------- */
  // Switched OFF for now: every soap can be ordered, and Mom confirms
  // availability when she replies. Change to true to show "Sold out" again.
  const SHOW_SOLD_OUT = false;
  window.saharaSoldOut = new Set();
  if (SHOW_SOLD_OUT) rpc("soap_availability")
    .then((rows) => {
      const soldOut = new Set((rows || []).filter((r) => !r.available).map((r) => r.slug));
      window.saharaSoldOut = soldOut;
      for (const card of document.querySelectorAll(".soap")) {
        const isOut = soldOut.has(card.dataset.soap);
        card.classList.toggle("is-sold-out", isOut);
        card.querySelector(".sold-out-badge")?.remove();
        if (isOut) {
          const badge = document.createElement("span");
          badge.className = "sold-out-badge";
          badge.textContent = "Sold out for now";
          card.querySelector(".soap-summary")?.append(badge);
        }
      }
      document.dispatchEvent(new Event("sahara:availability"));
    })
    .catch(() => { /* database asleep or offline: show everything as before */ });

  /* ---------- 2. Order request form ---------- */
  const cart = window.saharaCart;
  if (!cart) return;
  const dialog = cart.dialog;
  const form = dialog.querySelector("#order-form");
  const status = form.querySelector(".form-status");
  const send = form.querySelector(".order-send");
  const sent = dialog.querySelector(".order-sent");
  const fields = ["name", "contact", "area"].map((n) => form.elements[n]);

  form.hidden = false;
  dialog.querySelector(".ig-route-title").hidden = false;
  dialog.querySelector(".ig-route-note").textContent =
    "Copy your request, open our Instagram profile, and tap Message to paste and send it.";

  // Remember the customer's details on this device so repeat orders are quicker.
  const DETAILS_KEY = "sahara-details-v1";
  try {
    const saved = JSON.parse(localStorage.getItem(DETAILS_KEY)) || {};
    for (const field of fields) if (saved[field.name]) field.value = saved[field.name];
  } catch { /* storage unavailable */ }

  for (const field of fields) {
    field.addEventListener("input", () => field.removeAttribute("aria-invalid"));
  }

  dialog.addEventListener("close", () => { sent.hidden = true; });

  let sending = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;

    const missing = fields.filter((f) => f.value.trim().length < (f.name === "name" ? 1 : f.name === "area" ? 2 : 3));
    fields.forEach((f) => (missing.includes(f) ? f.setAttribute("aria-invalid", "true") : f.removeAttribute("aria-invalid")));
    if (missing.length) {
      status.className = "form-status is-error";
      status.textContent = "Please fill in your name, contact and delivery area.";
      missing[0].focus();
      return;
    }
    const items = cart.items();
    if (!items.length) return;

    sending = true;
    send.disabled = true;
    send.textContent = "Sending…";
    status.className = "form-status";
    status.textContent = "";

    try {
      await rpc("place_order", {
        customer_name: form.elements.name.value.trim(),
        contact: form.elements.contact.value.trim(),
        area: form.elements.area.value.trim(),
        notes: form.elements.notes.value.trim(),
        items: items.map(({ slug, qty }) => ({ slug, qty })),
      });
      try {
        localStorage.setItem(DETAILS_KEY, JSON.stringify(Object.fromEntries(fields.map((f) => [f.name, f.value.trim()]))));
      } catch { /* storage unavailable */ }
      form.elements.notes.value = "";
      cart.clear();
      const title = document.createElement("strong");
      title.textContent = "Thank you! Your order request is sent.";
      sent.replaceChildren(title, document.createTextNode(
        "We’ll message you soon to confirm availability, delivery and your total. Nothing is charged yet."));
      sent.hidden = false;
      sent.focus();
    } catch (error) {
      status.className = "form-status is-error";
      status.textContent = error.fromDatabase && !/violates|constraint|syntax/i.test(error.message)
        ? `${error.message} You can also send your order on Instagram below.`
        : "We couldn’t send it just now. Please try again, or send your order on Instagram below.";
    } finally {
      sending = false;
      send.disabled = false;
      send.textContent = "Send order request";
    }
  });
})();
