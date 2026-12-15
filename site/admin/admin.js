// Made by Sahara: order and stock dashboard.
// Uses supabase-js (vendor/) for sign-in and for reading/updating tables.
// What a signed-in person may see or change is decided by the database rules
// in supabase/01_setup.sql, not by this page.

const $ = (selector) => document.querySelector(selector);
const config = window.SAHARA_SHOP || {};

// Tiny helper to build elements safely (text is always set with textContent).
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el && typeof value !== "string") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function setStatus(el, message, isError = false) {
  el.textContent = message || "";
  el.classList.toggle("is-error", Boolean(isError));
}

const peso = (n) => `PHP ${Number(n).toLocaleString("en-PH")}`;
const when = (iso) => new Date(iso).toLocaleString("en-PH", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

const STATUS = {
  new: "New",
  confirmed: "Confirmed",
  paid: "Paid",
  shipped: "Shipped",
  done: "Done",
  cancelled: "Cancelled",
};
const NEXT = { new: ["confirmed", "Confirm order"], confirmed: ["paid", "Mark paid"], paid: ["shipped", "Mark shipped"], shipped: ["done", "Mark done"] };
const FILTERS = { todo: ["new", "confirmed", "paid"], shipped: ["shipped"], done: ["done"], cancelled: ["cancelled"] };

if (!config.url || !config.key || !window.supabase) {
  $("#setup-missing").hidden = false;
} else {
  start();
}

function start() {
  const db = window.supabase.createClient(config.url, config.key);
  let soaps = [];
  let filter = "todo";
  let refreshTimer = 0;

  /* ---------- Sign in and out ---------- */
  $("#sign-in").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    button.disabled = true;
    setStatus($("#sign-in-status"), "Signing in…");
    const { error } = await db.auth.signInWithPassword({
      email: $("#email").value.trim(),
      password: $("#password").value,
    });
    button.disabled = false;
    if (error) setStatus($("#sign-in-status"), "That email and password didn’t work. Please try again.", true);
    else { setStatus($("#sign-in-status"), ""); $("#password").value = ""; }
  });

  $("#sign-out").addEventListener("click", () => db.auth.signOut());

  db.auth.onAuthStateChange((_event, session) => {
    // Supabase advises not to await other calls inside this callback.
    setTimeout(() => (session ? showDashboard() : showSignIn()), 0);
  });

  function showSignIn() {
    clearInterval(refreshTimer);
    $("#dashboard").hidden = true;
    $("#sign-out").hidden = true;
    $("#sign-in").hidden = false;
  }

  let shown = false;
  async function showDashboard() {
    if (shown && !$("#dashboard").hidden) return;
    $("#sign-in").hidden = true;
    $("#sign-out").hidden = false;
    const { data: isAdmin, error } = await db.rpc("is_admin");
    if (error || !isAdmin) {
      $("#dashboard").hidden = true;
      $("#setup-missing").hidden = false;
      $("#setup-missing").textContent = error
        ? "Couldn’t reach the database. Check the internet connection and reload."
        : "This account isn’t on the dashboard list yet. Ask for it to be added, then reload.";
      return;
    }
    shown = true;
    $("#setup-missing").hidden = true;
    $("#dashboard").hidden = false;
    await loadSoaps();
    await loadOrders();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => { if (!document.hidden) loadOrders({ quiet: true }); }, 60000);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && shown && !$("#dashboard").hidden) loadOrders({ quiet: true });
  });

  /* ---------- Tabs ---------- */
  const tabs = [$("#tab-orders"), $("#tab-stock")];
  tabs.forEach((tab) => tab.addEventListener("click", () => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      $(`#${t.getAttribute("aria-controls")}`).hidden = !on;
    }
    if (tab.id === "tab-stock") loadSoaps(); else loadOrders({ quiet: true });
  }));

  /* ---------- Orders ---------- */
  for (const button of document.querySelectorAll("[data-filter]")) {
    button.addEventListener("click", () => {
      filter = button.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      loadOrders();
    });
  }
  $("#refresh").addEventListener("click", () => { loadSoaps(); loadOrders(); });

  async function loadOrders({ quiet = false } = {}) {
    const status = $("#orders-status");
    if (!quiet) setStatus(status, "Loading orders…");
    // Don't redraw while someone is typing in an order.
    if (quiet && $("#orders").contains(document.activeElement) && document.activeElement.matches("input, textarea, select")) return;

    const [list, count] = await Promise.all([
      db.from("orders")
        .select("id, created_at, customer_name, contact, area, notes, status, delivery_fee_php, admin_notes, order_items(soap_slug, qty)")
        .in("status", FILTERS[filter])
        .order("created_at", { ascending: filter !== "todo" ? false : true })
        .limit(200),
      db.from("orders").select("id", { count: "exact", head: true }).eq("status", "new"),
    ]);
    if (list.error) { setStatus(status, `Couldn’t load orders: ${list.error.message}`, true); return; }

    const pill = $("#new-count");
    pill.hidden = !count.count;
    pill.textContent = count.count || "";

    const orders = list.data;
    setStatus(status, orders.length ? "" : "No orders here.");
    $("#orders").replaceChildren(...orders.map(renderOrder));
  }

  function contactLink(contact) {
    const trimmed = contact.trim();
    const handle = trimmed.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "");
    const digits = trimmed.replace(/[\s()-]/g, "");
    if (/^(\+?63|0)9\d{9}$/.test(digits)) return h("a", { href: `tel:${digits}`, text: trimmed });
    if (/^[A-Za-z0-9._]{1,30}$/.test(handle) && !/^\d+$/.test(handle)) {
      return h("a", { href: `https://www.instagram.com/${handle}/`, target: "_blank", rel: "noopener", text: `@${handle}` });
    }
    return h("span", { text: trimmed });
  }

  function soapName(slug) { return soaps.find((s) => s.slug === slug)?.name || slug; }

  function totals(order) {
    const lines = order.order_items.map((i) => {
      const soap = soaps.find((s) => s.slug === i.soap_slug);
      return { name: soapName(i.soap_slug), qty: i.qty, price: soap?.price_php ?? null };
    });
    const bars = lines.reduce((a, l) => a + l.qty, 0);
    const priced = lines.every((l) => l.price !== null);
    const soapTotal = priced ? lines.reduce((a, l) => a + l.qty * l.price, 0) : null;
    const delivery = order.delivery_fee_php;
    const grand = soapTotal !== null && delivery !== null ? soapTotal + delivery : null;
    return { lines, bars, soapTotal, delivery, grand };
  }

  function replyText(order) {
    const t = totals(order);
    const first = order.customer_name.split(/\s+/)[0];
    const lines = [
      `Hi ${first}! Thank you for your order with Made by Sahara.`,
      "",
      ...t.lines.map((l) => `• ${l.name} × ${l.qty}`),
      "",
    ];
    if (t.soapTotal !== null) lines.push(`Soaps: ${peso(t.soapTotal)}`);
    lines.push(t.delivery !== null ? `Delivery: ${peso(t.delivery)}` : "Delivery: we’ll confirm the fee shortly.");
    if (t.grand !== null) lines.push(`Total: ${peso(t.grand)}`);
    lines.push("", "Please reply to confirm and we’ll send the payment details. Thank you!");
    return lines.join("\n");
  }

  function renderOrder(order) {
    const t = totals(order);
    const status = h("p", { class: "status", role: "status" });

    // The soaps in this order as a small table: Soap | Qty, then the totals.
    const money = t.grand !== null ? ["Total with delivery", peso(t.grand)]
      : t.soapTotal !== null ? ["Soaps (before delivery)", peso(t.soapTotal)] : null;
    const items = h("table", { class: "items" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Soap" }), h("th", { scope: "col", class: "qty", text: "Qty" }))),
      h("tbody", {}, t.lines.map((l) => h("tr", {}, h("td", { text: l.name }), h("td", { class: "qty", text: String(l.qty) })))),
      h("tfoot", {},
        h("tr", {}, h("td", { text: "Total bars" }), h("td", { class: "qty", text: String(t.bars) })),
        money && h("tr", { class: "money" }, h("td", { text: money[0] }), h("td", { class: "qty", text: money[1] }))));

    const feeInput = h("input", { id: `fee-${order.id}`, type: "number", inputMode: "numeric", min: "0", step: "1", value: order.delivery_fee_php ?? "" });
    const notesInput = h("textarea", { id: `note-${order.id}`, rows: 1, maxLength: 1000, placeholder: "Only you see this" });
    notesInput.value = order.admin_notes || "";

    async function save(patch, okMessage) {
      setStatus(status, "Saving…");
      const { error } = await db.from("orders").update(patch).eq("id", order.id);
      if (error) { setStatus(status, error.message, true); return false; }
      setStatus(status, okMessage);
      return true;
    }

    const saveDetails = h("button", {
      class: "button", type: "button", text: "Save fee and note",
      onclick: async () => {
        const raw = feeInput.value.trim();
        const fee = raw === "" ? null : Math.round(Number(raw));
        if (fee !== null && !(fee >= 0)) { setStatus(status, "The delivery fee must be a number.", true); return; }
        if (await save({ delivery_fee_php: fee, admin_notes: notesInput.value.trim() || null }, "Saved.")) {
          order.delivery_fee_php = fee;
          order.admin_notes = notesInput.value.trim() || null;
          reply.value = replyText(order);
          loadOrders({ quiet: true });
        }
      },
    });

    const select = h("select", { "aria-label": `Status of order ${order.id}` },
      Object.entries(STATUS).map(([value, label]) => h("option", { value, text: label, selected: value === order.status })));
    select.addEventListener("change", async () => {
      if (select.value === "cancelled" && !window.confirm(`Cancel order #${order.id}? Any soaps taken from stock go back.`)) {
        select.value = order.status; return;
      }
      if (await save({ status: select.value }, `Moved to ${STATUS[select.value]}.`)) { await loadSoaps(); loadOrders({ quiet: true }); }
      else select.value = order.status;
    });

    const next = NEXT[order.status];
    const nextButton = next && h("button", {
      class: "button primary", type: "button", text: next[1],
      onclick: async () => {
        nextButton.disabled = true;
        if (await save({ status: next[0] }, `Moved to ${STATUS[next[0]]}.`)) { await loadSoaps(); loadOrders({ quiet: true }); }
        nextButton.disabled = false;
      },
    });

    const reply = h("textarea", { readOnly: true, "aria-label": "Reply message" });
    reply.value = replyText(order);
    const copy = h("button", {
      class: "button", type: "button", text: "Copy reply",
      onclick: async () => {
        try { await navigator.clipboard.writeText(reply.value); setStatus(status, "Reply copied. Paste it in Instagram."); }
        catch { reply.focus(); reply.select(); setStatus(status, "Reply selected. Copy it from your phone’s menu."); }
      },
    });

    return h("li", { class: "card order" },
      h("div", { class: "order-head" },
        h("h3", {}, h("span", { class: "order-no", text: `#${order.id}` }), h("span", { text: order.customer_name })),
        h("span", { class: "when", text: when(order.created_at) }),
        h("span", { class: `state ${order.status}`, text: STATUS[order.status] })),
      h("div", { class: "who" }, contactLink(order.contact), h("span", { text: order.area })),
      items,
      order.notes && h("p", { class: "notes", text: order.notes }),
      h("div", { class: "edit" },
        h("div", {}, h("label", { for: feeInput.id, text: "Delivery fee (PHP)" }), feeInput),
        h("div", {}, h("label", { for: notesInput.id, text: "Your note" }), notesInput)),
      h("div", { class: "actions" }, nextButton, saveDetails, select),
      h("details", { class: "reply" }, h("summary", { text: "Reply message for the customer" }), reply, copy),
      status);
  }

  /* ---------- Stock ---------- */
  async function loadSoaps() {
    const status = $("#stock-status");
    const { data, error } = await db.from("soaps").select("*").order("sort_order");
    if (error) { setStatus(status, `Couldn’t load soaps: ${error.message}`, true); return; }
    soaps = data;
    if ($("#stock").contains(document.activeElement)) return; // don't redraw under her fingers
    $("#stock").replaceChildren(...soaps.map(renderSoap));
  }

  function renderSoap(soap) {
    const saved = h("span", { class: "saved", "aria-live": "polite" });
    const low = h("span", { class: "low" });
    const count = h("input", { id: `stock-${soap.slug}`, type: "number", inputMode: "numeric", min: "0", step: "1", value: soap.stock });
    const price = h("input", { id: `price-${soap.slug}`, type: "number", inputMode: "numeric", min: "0", step: "1", value: soap.price_php ?? "" });
    const active = h("input", { id: `active-${soap.slug}`, type: "checkbox", checked: soap.active });
    const row = h("li", { class: `card soap-row${soap.active ? "" : " is-hidden"}` });

    function showLow() { low.textContent = soap.stock === 0 ? "Sold out" : soap.stock <= 3 ? "Low" : ""; }
    showLow();

    let timer = 0;
    function saveSoon(patch, delay = 700) {
      clearTimeout(timer);
      saved.textContent = "";
      timer = setTimeout(async () => {
        const { error } = await db.from("soaps").update({ ...patch, updated_at: new Date().toISOString() }).eq("slug", soap.slug);
        if (error) { setStatus($("#stock-status"), `${soap.name}: ${error.message}`, true); return; }
        Object.assign(soap, patch);
        setStatus($("#stock-status"), "");
        saved.textContent = "Saved";
        showLow();
        row.classList.toggle("is-hidden", !soap.active);
      }, delay);
    }

    function setCount(value) {
      const n = Math.max(0, Math.round(Number(value) || 0));
      count.value = n;
      saveSoon({ stock: n });
    }

    count.setAttribute("aria-label", `${soap.name} in stock`);
    count.addEventListener("change", () => setCount(count.value));
    price.addEventListener("change", () => {
      const raw = price.value.trim();
      saveSoon({ price_php: raw === "" ? null : Math.max(0, Math.round(Number(raw) || 0)) }, 0);
    });
    active.addEventListener("change", () => saveSoon({ active: active.checked }, 0));

    row.append(
      h("h3", { text: soap.name }),
      h("div", { class: "counter" },
        h("button", { type: "button", "aria-label": `One less ${soap.name}`, text: "−", onclick: () => setCount(Number(count.value) - 1) }),
        count,
        h("button", { type: "button", "aria-label": `One more ${soap.name}`, text: "+", onclick: () => setCount(Number(count.value) + 1) })),
      h("div", { class: "soap-extra" },
        h("label", { for: price.id }, "Price PHP", price),
        h("label", { for: active.id }, active, "Can be ordered"),
        low, saved));
    return row;
  }
}
