// Made by Sahara: order, stock, supplies, sales and expenses dashboard.
// Uses supabase-js (vendor/) for sign-in and for reading/updating tables.
// What a signed-in person may see or change is decided by the database rules
// in supabase/01_setup.sql and 04 to 06, not by this page.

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

/* ---------- Money and dates (always Philippine time) ---------- */
// Whole pesos show as "₱250"; amounts with centavos always show two digits, "₱120.50".
// A loss shows with the minus sign first: "−₱19.75".
function peso(n) {
  const cents = Math.round(Number(n) * 100);
  const digits = cents % 100 === 0 ? 0 : 2;
  const text = (Math.abs(cents) / 100).toLocaleString("en-PH", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${cents < 0 ? "−" : ""}₱${text}`;
}
const when = (iso) => new Date(iso).toLocaleString("en-PH", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
// "2026-12-16" for a moment in time, in Manila.
function manilaDay(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
const thisMonth = () => manilaDay().slice(0, 7);
// "Dec 16" for a stored date like "2026-12-16".
const dayLabel = (ymd) => (ymd
  ? new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" })
  : "");
// The first moment of a month and of the next month, in Manila.
function monthRange(month) {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return {
    startDay: `${month}-01`, endDay: `${next}-01`,
    start: `${month}-01T00:00:00+08:00`, end: `${next}-01T00:00:00+08:00`,
  };
}
const monthLabel = (month) => new Date(`${month}-15T12:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "long", year: "numeric" });

/* ---------- Labels ---------- */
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
const COUNTED = ["confirmed", "paid", "shipped", "done"]; // statuses that count as a sale
const SOURCE = { website: "Website", instagram: "Instagram", in_person: "In person", other: "Other" };
const PAYMENT = { gcash: "GCash", bank: "Bank transfer", cash: "Cash", cod: "Cash on delivery", other: "Other" };
const CATEGORY = { ingredients: "Ingredients", packaging: "Packaging", delivery: "Delivery", equipment: "Equipment", other: "Other" };
const COURIERS = ["Lalamove", "Grab", "J&T Express", "LBC", "Ninja Van", "Pickup"]; // typing suggestions only
const SECTIONS = {
  base: "Base oils & lye", essential_oils: "Essential oils", fragrance_oils: "Fragrance oils", extracts: "Extracts & actives",
  colours: "Colours & clays", add_ins: "Add-ins", packaging: "Packaging", equipment: "Equipment",
};
const CONDITIONS = { good: "Good", replace: "Needs replacing" };
const UNITS = ["g", "kg", "ml", "L", "pcs"];
// "1,500 g", "2.5 L"
const amountLabel = (n, unit) => `${Number(n).toLocaleString("en-PH", { maximumFractionDigits: 2 })} ${unit}`;

const ORDER_FIELDS = "id, created_at, customer_name, contact, area, notes, status, source, delivery_fee_php, admin_notes, "
  + "payment_method, amount_paid_php, paid_on, payment_ref, courier, tracking_no, shipped_on, "
  + "order_items(soap_slug, qty, unit_price_php)";

// Plain-English version of a database error.
function dbMessage(error) {
  const text = error?.message || String(error);
  if (/supplies_name_key/.test(text)) return "That name is already on the list.";
  if (/does not exist|schema cache|Could not find the/i.test(text) && /amount|low_at|unit/i.test(text) && !/amount_php|amount_paid/.test(text)) {
    return "The database needs the supply amounts update (supabase/06_supply_amounts.sql). Run it in Supabase, then reload.";
  }
  if (/does not exist|schema cache|Could not find the/i.test(text) && /suppl/i.test(text)) {
    return "The database needs the supplies update (supabase/05_supplies.sql). Run it in Supabase, then reload.";
  }
  if (/does not exist|schema cache|Could not find the/i.test(text)) {
    return "The database needs the business-tools update (supabase/04_business_tools.sql). Run it in Supabase, then reload.";
  }
  return text;
}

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

  // Typing suggestions for the courier boxes.
  document.body.append(h("datalist", { id: "couriers" }, COURIERS.map((c) => h("option", { value: c }))));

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

  // The top bar shows the shop name when signed out, and the open section when signed in.
  function showPageName(inApp = true) {
    const label = inApp ? document.querySelector('[role="tab"][aria-selected="true"] .tab-label').textContent : "";
    $(".bar").classList.toggle("in-app", inApp);
    $("#page-title").textContent = label;
    document.title = label ? `${label} · Made by Sahara` : "Made by Sahara dashboard";
  }

  function showSignIn() {
    clearInterval(refreshTimer);
    showPageName(false);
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
      showPageName(false);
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
    showPageName();
    $("#sales-month").value ||= thisMonth();
    $("#expense-month").value ||= thisMonth();
    $("#ex-date").value ||= manilaDay();
    await loadSoaps();
    await loadOrders();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => { if (!document.hidden && !$("#orders-panel").hidden) loadOrders({ quiet: true }); }, 60000);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && shown && !$("#dashboard").hidden && !$("#orders-panel").hidden) loadOrders({ quiet: true });
  });

  /* ---------- Tabs ---------- */
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const onTab = {
    "tab-orders": () => loadOrders({ quiet: true }),
    "tab-stock": () => loadSoaps(),
    "tab-supplies": () => loadSupplies(),
    "tab-sales": () => loadSales(),
    "tab-expenses": () => loadExpenses(),
  };
  tabs.forEach((tab) => tab.addEventListener("click", () => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      $(`#${t.getAttribute("aria-controls")}`).hidden = !on;
    }
    showPageName();
    window.scrollTo(0, 0); // each section starts at its top
    onTab[tab.id]();
  }));

  /* =====================================================================
     Orders
     ===================================================================== */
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
    // Don't redraw while someone is typing in an order.
    if (quiet && $("#orders").contains(document.activeElement) && document.activeElement.matches("input, textarea, select")) return;
    if (!quiet) setStatus(status, "Loading orders…");

    const [list, count] = await Promise.all([
      db.from("orders")
        .select(ORDER_FIELDS)
        .in("status", FILTERS[filter])
        .order("created_at", { ascending: filter === "todo" })
        .limit(200),
      db.from("orders").select("id", { count: "exact", head: true }).eq("status", "new"),
    ]);
    if (list.error) { setStatus(status, `Couldn’t load orders: ${dbMessage(list.error)}`, true); return; }

    const pill = $("#new-count");
    pill.hidden = !count.count;
    pill.textContent = count.count || "";

    // Keep open sections open after a refresh.
    const open = new Set([...$("#orders").querySelectorAll("details[open]")].map((d) => d.dataset.key));
    const orders = list.data;
    setStatus(status, orders.length ? "" : "No orders here.");
    $("#orders").replaceChildren(...orders.map(renderOrder));
    for (const d of $("#orders").querySelectorAll("details")) if (open.has(d.dataset.key)) d.open = true;
  }

  function contactLink(contact) {
    const trimmed = contact.trim();
    const handle = trimmed.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "");
    const digits = trimmed.replace(/[\s()-]/g, "");
    if (/^(\+?63|0)9\d{9}$/.test(digits)) return h("a", { href: `tel:${digits}`, text: trimmed });
    if (/^[A-Za-z0-9._]{1,30}$/.test(handle) && !/^\d+$/.test(handle) && trimmed.toLowerCase() !== "in person") {
      return h("a", { href: `https://www.instagram.com/${handle}/`, target: "_blank", rel: "noopener", text: `@${handle}` });
    }
    return h("span", { text: trimmed });
  }

  function soapName(slug) { return soaps.find((s) => s.slug === slug)?.name || slug; }

  // The price for one soap in an order: the price saved when it was confirmed,
  // otherwise today's price from the Stock tab.
  function itemPrice(item) {
    if (item.unit_price_php !== null && item.unit_price_php !== undefined) return item.unit_price_php;
    return soaps.find((s) => s.slug === item.soap_slug)?.price_php ?? null;
  }

  function totals(order) {
    const lines = order.order_items.map((i) => ({ slug: i.soap_slug, name: soapName(i.soap_slug), qty: i.qty, price: itemPrice(i) }));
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

  // One line that sums up payment and delivery, e.g. "GCash · ₱520 paid Dec 16 · J&T Express".
  function paySummary(order) {
    const t = totals(order);
    const parts = [];
    if (order.payment_method) parts.push(PAYMENT[order.payment_method]);
    if (order.amount_paid_php !== null) parts.push(`${peso(order.amount_paid_php)} paid`);
    if (order.paid_on) parts.push(order.amount_paid_php !== null ? dayLabel(order.paid_on) : `paid ${dayLabel(order.paid_on)}`);
    if (order.courier) parts.push(order.courier);
    if (order.shipped_on) parts.push(`shipped ${dayLabel(order.shipped_on)}`);
    if (t.grand !== null && order.amount_paid_php !== null && order.amount_paid_php < t.grand) {
      parts.push(`balance ${peso(t.grand - order.amount_paid_php)}`);
    }
    return parts.length ? parts.join(" · ") : "Not recorded yet";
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
      if (error) { setStatus(status, dbMessage(error), true); return false; }
      setStatus(status, okMessage);
      return true;
    }

    const saveDetails = h("button", {
      class: "button", type: "button", text: "Save fee and note",
      onclick: async () => {
        const raw = feeInput.value.trim();
        const fee = raw === "" ? null : Math.round(Number(raw));
        if (feeInput.validity.badInput || (fee !== null && !(fee >= 0))) { setStatus(status, "The delivery fee must be a number.", true); return; }
        if (await save({ delivery_fee_php: fee, admin_notes: notesInput.value.trim() || null }, "Saved.")) {
          order.delivery_fee_php = fee;
          order.admin_notes = notesInput.value.trim() || null;
          reply.value = replyText(order);
          payLine.textContent = paySummary(order);
          loadOrders({ quiet: true });
        }
      },
    });

    const select = h("select", { id: `st-${order.id}` },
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

    /* Payment and delivery */
    const pay = {
      method: h("select", { id: `pm-${order.id}` },
        h("option", { value: "", text: "Not set" }),
        Object.entries(PAYMENT).map(([value, label]) => h("option", { value, text: label, selected: value === order.payment_method }))),
      amount: h("input", { id: `pa-${order.id}`, type: "number", inputMode: "numeric", min: "0", step: "1", value: order.amount_paid_php ?? "" }),
      date: h("input", { id: `pd-${order.id}`, type: "date", value: order.paid_on ?? "" }),
      ref: h("input", { id: `pr-${order.id}`, maxLength: 100, autocomplete: "off", value: order.payment_ref ?? "" }),
      courier: h("input", { id: `co-${order.id}`, maxLength: 60, list: "couriers", autocomplete: "off", value: order.courier ?? "" }),
      tracking: h("input", { id: `tn-${order.id}`, maxLength: 100, autocomplete: "off", value: order.tracking_no ?? "" }),
      shipped: h("input", { id: `sd-${order.id}`, type: "date", value: order.shipped_on ?? "" }),
    };
    const payLine = h("span", { class: "pay-line", text: paySummary(order) });
    const field = (input, label) => h("div", {}, h("label", { for: input.id, text: label }), input);
    const savePay = h("button", {
      class: "button", type: "button", text: "Save payment and delivery",
      onclick: async () => {
        const raw = pay.amount.value.trim();
        const amount = raw === "" ? null : Math.round(Number(raw));
        if (pay.amount.validity.badInput || (amount !== null && !(amount >= 0))) { setStatus(status, "The amount paid must be a number.", true); return; }
        const patch = {
          payment_method: pay.method.value || null,
          amount_paid_php: amount,
          paid_on: pay.date.value || null,
          payment_ref: pay.ref.value.trim() || null,
          courier: pay.courier.value.trim() || null,
          tracking_no: pay.tracking.value.trim() || null,
          shipped_on: pay.shipped.value || null,
        };
        savePay.disabled = true;
        if (await save(patch, "Payment and delivery saved.")) {
          Object.assign(order, patch);
          payLine.textContent = paySummary(order);
        }
        savePay.disabled = false;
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
        h("div", { class: "order-title" },
          h("h3", {}, h("span", { class: "order-no", text: `#${order.id}` }), h("span", { text: order.customer_name })),
          h("span", { class: `state ${order.status}`, text: STATUS[order.status] })),
        h("div", { class: "order-meta" },
          h("span", { class: "when", text: when(order.created_at) }),
          h("span", { class: `source ${order.source || "website"}`, text: SOURCE[order.source] || "Website" }))),
      h("div", { class: "who" }, contactLink(order.contact), h("span", { text: order.area })),
      items,
      order.notes && h("p", { class: "notes", text: order.notes }),
      h("div", { class: "edit" },
        h("div", {}, h("label", { for: feeInput.id, text: "Delivery fee (₱)" }), feeInput),
        h("div", {}, h("label", { for: notesInput.id, text: "Your note" }), notesInput)),
      h("div", { class: "actions" }, nextButton, saveDetails,
        h("div", { class: "status-pick" }, h("label", { for: select.id, text: "Order status" }), select)),
      h("details", { class: "more", "data-key": `pay-${order.id}` },
        h("summary", {}, h("span", { text: "Payment and delivery" }), payLine),
        h("div", { class: "pay-grid" },
          field(pay.method, "Payment method"),
          field(pay.amount, "Amount paid (₱)"),
          field(pay.date, "Date paid"),
          field(pay.ref, "Reference no."),
          field(pay.courier, "Courier"),
          field(pay.tracking, "Tracking no."),
          field(pay.shipped, "Date shipped")),
        savePay),
      h("details", { class: "reply", "data-key": `reply-${order.id}` }, h("summary", { text: "Reply message for the customer" }), reply, copy),
      status);
  }

  /* ---------- New order (Instagram / in person) ---------- */
  const newOrder = $("#new-order");
  const newOrderOpen = $("#new-order-open");

  function sourceChoice() { return newOrder.querySelector('input[name="source"]:checked').value; }
  function showSourceHints() {
    const inPerson = sourceChoice() === "in_person";
    newOrder.querySelectorAll("[data-in-person-optional]").forEach((el) => { el.hidden = !inPerson; });
  }

  function buildSoapPicker() {
    $("#new-order-soaps").replaceChildren(...soaps.map((soap) => {
      const qty = h("input", {
        id: `no-qty-${soap.slug}`, type: "number", inputMode: "numeric", min: "0", max: "99", step: "1", value: "0",
        "data-slug": soap.slug, "aria-label": `How many ${soap.name}`,
      });
      const set = (n) => { qty.value = String(Math.min(99, Math.max(0, Math.round(Number(n) || 0)))); };
      qty.addEventListener("change", () => set(qty.value));
      return h("li", {},
        h("span", { class: "pick-name" },
          h("span", { text: soap.name }),
          h("span", { class: "pick-stock", text: `${soap.stock} in stock${soap.active ? "" : " · hidden on website"}` })),
        h("div", { class: "counter" },
          h("button", { type: "button", "aria-label": `One less ${soap.name}`, text: "−", onclick: () => set(Number(qty.value) - 1) }),
          qty,
          h("button", { type: "button", "aria-label": `One more ${soap.name}`, text: "+", onclick: () => set(Number(qty.value) + 1) })));
    }));
  }

  function openNewOrder() {
    if (newOrder.hidden) {
      newOrder.reset();
      showSourceHints();
      buildSoapPicker();
      setStatus($("#new-order-status"), "");
      newOrder.hidden = false;
      newOrderOpen.setAttribute("aria-expanded", "true");
    }
    newOrder.elements.name.focus();
  }
  function closeNewOrder() {
    newOrder.hidden = true;
    newOrderOpen.setAttribute("aria-expanded", "false");
    newOrderOpen.focus();
  }

  newOrderOpen.addEventListener("click", openNewOrder);
  $("#new-order-cancel").addEventListener("click", closeNewOrder);
  newOrder.querySelectorAll('input[name="source"]').forEach((r) => r.addEventListener("change", showSourceHints));

  newOrder.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $("#new-order-status");
    const f = newOrder.elements;
    const source = sourceChoice();
    const name = f.name.value.trim();
    const contact = f.contact.value.trim();
    const area = f.area.value.trim();
    const items = [...newOrder.querySelectorAll("[data-slug]")]
      .map((input) => ({ slug: input.dataset.slug, qty: Math.round(Number(input.value) || 0) }))
      .filter((i) => i.qty > 0);

    let problem = "";
    if (!name) problem = "Please enter the customer’s name.";
    else if (source !== "in_person" && !contact) problem = "Please enter their Instagram handle or mobile number.";
    else if (source !== "in_person" && !area) problem = "Please enter the delivery area.";
    else if (!items.length) problem = "Add at least one soap.";
    else if (items.some((i) => i.qty > 99)) problem = "Each soap can be 99 at most.";
    if (problem) { setStatus(status, problem, true); return; }

    const button = newOrder.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus(status, "Saving…");
    const markDone = f.done.checked;
    const { data: orderId, error } = await db.rpc("admin_add_order", {
      customer_name: name, contact, area, notes: f.notes.value.trim(), source, items, mark_done: markDone,
    });
    button.disabled = false;
    if (error) { setStatus(status, dbMessage(error), true); return; }

    closeNewOrder();
    await loadSoaps();
    await loadOrders();
    setStatus($("#orders-status"), markDone
      ? `Order #${orderId} saved as Done. You’ll find it under “Done”.`
      : `Order #${orderId} saved. It’s in “To do”, ready to confirm.`);
  });

  /* =====================================================================
     Stock
     ===================================================================== */
  async function loadSoaps() {
    const status = $("#stock-status");
    const { data, error } = await db.from("soaps").select("*").order("sort_order");
    if (error) { setStatus(status, `Couldn’t load soaps: ${dbMessage(error)}`, true); return; }
    soaps = data;
    if ($("#stock").contains(document.activeElement)) return; // don't redraw under her fingers
    $("#stock").replaceChildren(...soaps.map(renderSoap));
  }

  function renderSoap(soap) {
    const saved = h("span", { class: "saved", "aria-live": "polite" });
    const low = h("span", { class: "low" });
    const count = h("input", { id: `stock-${soap.slug}`, type: "number", inputMode: "numeric", min: "0", step: "1", value: soap.stock });
    const price = h("input", { id: `price-${soap.slug}`, class: "price", type: "number", inputMode: "numeric", min: "0", step: "1", value: soap.price_php ?? "", placeholder: "?" });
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
        if (error) { setStatus($("#stock-status"), `${soap.name}: ${dbMessage(error)}`, true); return; }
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

    // Name on top, then one line each: label on the left, its box on the right.
    row.append(
      h("div", { class: "soap-head" }, h("h3", { text: soap.name }), low),
      h("div", { class: "soap-line" },
        h("label", { for: count.id, text: "In stock" }),
        h("div", { class: "counter" },
          h("button", { type: "button", "aria-label": `One less ${soap.name}`, text: "−", onclick: () => setCount(Number(count.value) - 1) }),
          count,
          h("button", { type: "button", "aria-label": `One more ${soap.name}`, text: "+", onclick: () => setCount(Number(count.value) + 1) }))),
      h("div", { class: "soap-line" }, h("label", { for: price.id, text: "Price (₱)" }), price),
      h("div", { class: "soap-line" }, h("label", { class: "check", for: active.id }, active, "Can be ordered"), saved));
    return row;
  }

  /* =====================================================================
     Sales
     ===================================================================== */
  let salesData = null; // { month, orders, expenses } for the CSV downloads
  let salesTicket = 0;

  // One way of writing the same customer, so "@Ana.C" and "ana.c" count once.
  function customerKey(contact) {
    const s = (contact || "").trim().toLowerCase();
    if (!s || s === "in person") return null;
    const digits = s.replace(/[\s()-]/g, "");
    if (/^(\+?63|0)9\d{9}$/.test(digits)) return `0${digits.slice(-10)}`;
    return s.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, "");
  }

  async function fetchMonth(month) {
    const r = monthRange(month);
    const [orders, prior, expenses] = await Promise.all([
      db.from("orders").select(ORDER_FIELDS).gte("created_at", r.start).lt("created_at", r.end).order("created_at").limit(1000),
      db.from("orders").select("contact").in("status", COUNTED).lt("created_at", r.start).limit(1000),
      db.from("expenses").select("*").gte("spent_on", r.startDay).lt("spent_on", r.endDay)
        .order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(1000),
    ]);
    const error = orders.error || prior.error || expenses.error;
    if (error) throw error;
    return { month, orders: orders.data, prior: prior.data, expenses: expenses.data };
  }

  $("#sales-month").addEventListener("change", () => loadSales());

  async function loadSales() {
    const month = $("#sales-month").value || thisMonth();
    const status = $("#sales-status");
    const ticket = ++salesTicket;
    setStatus(status, "Adding up…");
    let data;
    try { data = await fetchMonth(month); }
    catch (error) { if (ticket === salesTicket) setStatus(status, `Couldn’t load sales: ${dbMessage(error)}`, true); return; }
    if (ticket !== salesTicket) return; // a newer month was picked meanwhile
    salesData = data;
    setStatus(status, "");
    $("#sales").replaceChildren(...renderSales(data));
  }

  function summarize(data) {
    const counted = data.orders.filter((o) => COUNTED.includes(o.status));
    const bySoap = new Map();
    const bySource = new Map();
    let soapSales = 0, bars = 0, unpricedBars = 0, deliveryFees = 0;
    for (const order of counted) {
      bySource.set(order.source || "website", (bySource.get(order.source || "website") || 0) + 1);
      deliveryFees += order.delivery_fee_php || 0;
      for (const item of order.order_items) {
        const price = itemPrice(item);
        const row = bySoap.get(item.soap_slug) || { name: soapName(item.soap_slug), bars: 0, sales: 0, unpriced: 0 };
        row.bars += item.qty;
        bars += item.qty;
        if (price === null) { unpricedBars += item.qty; row.unpriced += item.qty; }
        else { row.sales += item.qty * price; soapSales += item.qty * price; }
        bySoap.set(item.soap_slug, row);
      }
    }
    const byCategory = new Map();
    let expenses = 0;
    for (const e of data.expenses) {
      const amount = Number(e.amount_php);
      expenses += amount;
      byCategory.set(e.category, (byCategory.get(e.category) || 0) + amount);
    }
    const before = new Set(data.prior.map((o) => customerKey(o.contact)).filter(Boolean));
    const customers = new Set(counted.map((o) => customerKey(o.contact)).filter(Boolean));
    const returning = [...customers].filter((c) => before.has(c)).length;
    const inPersonUnknown = counted.filter((o) => !customerKey(o.contact)).length;
    expenses = Math.round(expenses * 100) / 100;
    const profit = Math.round((soapSales + deliveryFees - expenses) * 100) / 100;
    return { counted, bySoap, bySource, byCategory, soapSales, bars, unpricedBars, deliveryFees, expenses, profit, customers: customers.size, returning, inPersonUnknown };
  }

  function table(headings, rows, rightCols = []) {
    return h("table", { class: "items" },
      h("thead", {}, h("tr", {}, headings.map((text, i) => h("th", { scope: "col", class: rightCols.includes(i) ? "qty" : null, text })))),
      h("tbody", {}, rows.map((cells) => h("tr", {}, cells.map((text, i) => h("td", { class: rightCols.includes(i) ? "qty" : null, text: String(text) }))))));
  }

  function renderSales(data) {
    const s = summarize(data);
    const tile = (label, value, extra = "") => h("div", { class: `tile${extra}` }, h("span", { class: "tile-label", text: label }), h("strong", { text: value }));
    const out = [
      h("h2", { class: "panel-title", text: monthLabel(data.month) }),
      h("div", { class: "tiles" },
        tile("Soap sales", peso(s.soapSales)),
        tile("Delivery fees charged", peso(s.deliveryFees)),
        tile("Expenses", peso(s.expenses)),
        tile("Profit", peso(s.profit), s.profit < 0 ? " is-negative" : " is-profit")),
      h("p", { class: "hint", text: "Profit = soap sales + delivery fees − expenses. Record what you pay couriers as a Delivery expense so it balances out." }),
      h("ul", { class: "facts" },
        h("li", {}, h("strong", { text: String(s.counted.length) }), ` order${s.counted.length === 1 ? "" : "s"}`),
        h("li", {}, h("strong", { text: String(s.bars) }), ` bar${s.bars === 1 ? "" : "s"} sold`),
        h("li", {}, h("strong", { text: String(s.customers) }), ` customer${s.customers === 1 ? "" : "s"}`,
          s.customers ? ` (${s.returning} returning)` : "")),
    ];
    if (s.unpricedBars) {
      out.push(h("p", { class: "notice", text: `${s.unpricedBars} bar${s.unpricedBars === 1 ? " has" : "s have"} no price yet, so ${s.unpricedBars === 1 ? "it isn’t" : "they aren’t"} in the peso totals. Set the prices in the Stock tab.` }));
    }
    if (s.inPersonUnknown) {
      out.push(h("p", { class: "hint", text: `${s.inPersonUnknown} in-person sale${s.inPersonUnknown === 1 ? "" : "s"} without contact details ${s.inPersonUnknown === 1 ? "isn’t" : "aren’t"} included in the customer count.` }));
    }
    if (!s.counted.length && !data.expenses.length) {
      out.push(h("p", { class: "hint", text: "Nothing recorded for this month yet." }));
      return out;
    }

    const soapsSold = [...s.bySoap.values()].sort((a, b) => b.bars - a.bars || b.sales - a.sales);
    if (soapsSold.length) {
      out.push(h("h3", { class: "section-title", text: "Best sellers" }),
        table(["Soap", "Bars", "Sales"], soapsSold.map((r) => [r.name, r.bars,
          !r.unpriced ? peso(r.sales) : r.sales ? `${peso(r.sales)} + ${r.unpriced} unpriced` : "No price yet"]), [1, 2]));
    }
    if (s.bySource.size) {
      out.push(h("h3", { class: "section-title", text: "Where orders came from" }),
        table(["Source", "Orders"], Object.keys(SOURCE).filter((k) => s.bySource.has(k)).map((k) => [SOURCE[k], s.bySource.get(k)]), [1]));
    }
    if (s.byCategory.size) {
      out.push(h("h3", { class: "section-title", text: "Expenses by category" }),
        table(["Category", "Amount"], Object.keys(CATEGORY).filter((k) => s.byCategory.has(k)).map((k) => [CATEGORY[k], peso(s.byCategory.get(k))]), [1]));
    }
    out.push(h("p", { class: "hint", text: "Sales count orders that are Confirmed, Paid, Shipped or Done, by the day the order came in. New and Cancelled orders aren’t counted." }));
    return out;
  }

  /* ---------- CSV downloads ---------- */
  // Excel treats a cell starting with = + - @ as a formula; a leading ' stops that.
  function csvCell(value) {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }
  function downloadCsv(filename, rows) {
    const csv = "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = h("a", { href: url, download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function currentSalesData() {
    const month = $("#sales-month").value || thisMonth();
    if (salesData?.month !== month) await loadSales();
    return salesData?.month === month ? salesData : null;
  }

  $("#download-orders").addEventListener("click", async () => {
    const data = await currentSalesData();
    if (!data) return;
    const rows = [["Order no.", "Date", "Source", "Status", "Customer", "Contact", "Area", "Soaps", "Bars",
      "Soap total (PHP)", "Delivery fee (PHP)", "Total (PHP)", "Payment method", "Amount paid (PHP)", "Date paid",
      "Reference no.", "Courier", "Tracking no.", "Date shipped", "Customer notes", "Your notes"]];
    for (const o of data.orders) {
      const t = totals(o);
      rows.push([o.id, manilaDay(new Date(o.created_at)), SOURCE[o.source] || "Website", STATUS[o.status], o.customer_name, o.contact, o.area,
        t.lines.map((l) => `${l.name} x${l.qty}`).join("; "), t.bars,
        t.soapTotal ?? "", t.delivery ?? "", t.grand ?? "", PAYMENT[o.payment_method] || "", o.amount_paid_php ?? "", o.paid_on || "",
        o.payment_ref || "", o.courier || "", o.tracking_no || "", o.shipped_on || "", o.notes || "", o.admin_notes || ""]);
    }
    downloadCsv(`sahara-orders-${data.month}.csv`, rows);
    setStatus($("#sales-status"), `Downloaded ${data.orders.length} order${data.orders.length === 1 ? "" : "s"}.`);
  });

  $("#download-expenses").addEventListener("click", async () => {
    const data = await currentSalesData();
    if (!data) return;
    const rows = [["Date", "What it was for", "Category", "Where from", "Amount (PHP)", "Amount bought", "Notes"]];
    for (const e of [...data.expenses].reverse()) {
      rows.push([e.spent_on, e.item, CATEGORY[e.category] || e.category, e.supplier || "", Number(e.amount_php),
        e.bought_amount ? amountLabel(e.bought_amount, e.bought_unit) : "", e.notes || ""]);
    }
    downloadCsv(`sahara-expenses-${data.month}.csv`, rows);
    setStatus($("#sales-status"), `Downloaded ${data.expenses.length} expense${data.expenses.length === 1 ? "" : "s"}.`);
  });

  /* =====================================================================
     Expenses
     ===================================================================== */
  const expenseForm = $("#expense-form");
  let expensesTicket = 0;

  expenseForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $("#expense-form-status");
    const f = expenseForm.elements;
    const item = f.what.value.trim();
    const rawAmount = f.amount.value.trim();
    const amount = Math.round(Number(rawAmount) * 100) / 100;
    let problem = "";
    if (!f.spent_on.value) problem = "Please choose the date.";
    else if (f.amount.validity.badInput || rawAmount === "" || !(amount >= 0)) problem = "Please enter the amount, for example 850 or 849.75.";
    else if (!item) problem = "Please write what the expense was for.";
    if (problem) { setStatus(status, problem, true); return; }

    const button = expenseForm.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus(status, "Saving…");
    const { error } = await db.from("expenses").insert({
      spent_on: f.spent_on.value,
      amount_php: amount,
      item,
      category: f.category.value,
      supplier: f.supplier.value.trim() || null,
      notes: f.notes.value.trim() || null,
    });
    button.disabled = false;
    if (error) { setStatus(status, dbMessage(error), true); return; }

    const keepDate = f.spent_on.value;
    const keepCategory = f.category.value;
    expenseForm.reset();
    f.spent_on.value = keepDate;
    f.category.value = keepCategory;
    setStatus(status, `Saved: ${item}, ${peso(amount)}.`);
    salesData = null; // sales totals need re-adding
    $("#expense-month").value = keepDate.slice(0, 7);
    loadExpenses();
    f.amount.focus();
  });

  $("#expense-month").addEventListener("change", () => loadExpenses());

  async function loadExpenses() {
    const month = $("#expense-month").value || thisMonth();
    const r = monthRange(month);
    const status = $("#expenses-status");
    const ticket = ++expensesTicket;
    setStatus(status, "Loading expenses…");
    const { data, error } = await db.from("expenses").select("*")
      .gte("spent_on", r.startDay).lt("spent_on", r.endDay)
      .order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(1000);
    if (ticket !== expensesTicket) return;
    if (error) { setStatus(status, `Couldn’t load expenses: ${dbMessage(error)}`, true); return; }
    const total = Math.round(data.reduce((a, e) => a + Number(e.amount_php), 0) * 100) / 100;
    setStatus(status, data.length ? `${monthLabel(month)}: ${data.length} expense${data.length === 1 ? "" : "s"}, ${peso(total)} in total.` : `No expenses recorded for ${monthLabel(month)}.`);
    $("#expenses").replaceChildren(...data.map(renderExpense));
  }

  function renderExpense(e) {
    const del = h("button", {
      class: "link-button", type: "button", text: "Delete", "aria-label": `Delete ${e.item}`,
      onclick: async () => {
        if (!window.confirm(`Delete “${e.item}” (${peso(e.amount_php)})?`)) return;
        del.disabled = true;
        const { error } = await db.from("expenses").delete().eq("id", e.id);
        if (error) { del.disabled = false; setStatus($("#expenses-status"), dbMessage(error), true); return; }
        salesData = null;
        loadExpenses();
      },
    });
    return h("li", { class: "card expense" },
      h("div", { class: "expense-main" },
        h("span", { class: "expense-date", text: dayLabel(e.spent_on) }),
        h("strong", { class: "expense-item", text: e.item }),
        h("span", { class: "expense-amount", text: peso(e.amount_php) })),
      h("div", { class: "expense-meta" },
        h("span", { class: "tag", text: CATEGORY[e.category] || e.category }),
        e.bought_amount && h("span", { text: amountLabel(e.bought_amount, e.bought_unit) }),
        e.supplier && h("span", { text: e.supplier }),
        e.notes && h("span", { class: "expense-notes", text: e.notes }),
        del));
  }

  /* =====================================================================
     Supplies: raw materials (amount left) and equipment (how many, good /
     needs replacing). "Bought it" records an
     expense linked to the item; the database then restocks the item and adds
     the amount bought (supabase/05_supplies.sql + 06_supply_amounts.sql).
     ===================================================================== */
  let supplies = [];
  let lastBought = new Map(); // supply id -> its newest linked expense
  let suppliesTicket = 0;

  const isEquipment = (s) => s.kind === "equipment";
  const hasAmount = (s) => s.amount !== null && s.amount !== undefined;
  // A raw material's state comes only from its amount: 0 is out, at or below
  // "running low at" is low. Blank means not counted, so nothing is assumed.
  // (The table's own "level" column isn't used here any more.)
  function stateOf(s) {
    if (isEquipment(s)) return s.condition;
    if (!hasAmount(s)) return "unknown";
    if (s.amount === 0) return "out";
    return s.low_at !== null && s.low_at !== undefined && s.amount <= s.low_at ? "low" : "enough";
  }
  const needsBuying = (s) => ["out", "low", "replace"].includes(stateOf(s));
  const needLabel = (s) => ({ out: "out", low: "running low", replace: "needs replacing" })[stateOf(s)];
  const leftText = (s) => (!isEquipment(s) && hasAmount(s) && s.amount > 0 ? `${amountLabel(s.amount, s.unit)} left` : "");
  const expenseCategoryFor = (s) => (isEquipment(s) ? "equipment" : s.section === "packaging" ? "packaging" : "ingredients");
  // "Dec 12", or "Dec 12, 2025" when it isn't this year.
  const dateLabel = (ymd) => (ymd.slice(0, 4) === manilaDay().slice(0, 4) ? dayLabel(ymd) : `${dayLabel(ymd)}, ${ymd.slice(0, 4)}`);
  // A typed amount: null when blank, NaN when it isn't a usable number, else rounded to 2 decimals.
  function readAmount(input) {
    if (input.validity.badInput) return NaN;
    const raw = input.value.trim();
    if (raw === "") return null;
    const n = Math.round(Number(raw) * 100) / 100;
    return n >= 0 && n < 1e8 ? n : NaN;
  }
  const unitPicker = (id, selected, label) => h("select", { id, "aria-label": label },
    UNITS.map((u) => h("option", { value: u, text: u, selected: u === selected })));

  async function loadSupplies({ message = "" } = {}) {
    const status = $("#supplies-status");
    const ticket = ++suppliesTicket;
    if (!supplies.length) setStatus(status, "Loading supplies…");
    const [list, bought] = await Promise.all([
      db.from("supplies").select("*").order("name"),
      db.from("expenses").select("supply_id, spent_on, amount_php, supplier, bought_amount, bought_unit")
        .not("supply_id", "is", null)
        .order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(2000),
    ]);
    if (ticket !== suppliesTicket) return; // a newer load started meanwhile
    const error = list.error || bought.error;
    if (error) { setStatus(status, `Couldn’t load supplies: ${dbMessage(error)}`, true); return; }
    supplies = list.data.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    lastBought = new Map();
    for (const e of bought.data) if (!lastBought.has(e.supply_id)) lastBought.set(e.supply_id, e);
    setStatus(status, message);
    renderShopping();
    $("#supplies").replaceChildren(...Object.keys(SECTIONS).map(renderSection));
  }

  function renderSection(key) {
    const items = supplies.filter((s) => s.section === key);
    return h("section", { class: "supply-section", "aria-labelledby": `sec-${key}` },
      h("h2", { class: "section-title", id: `sec-${key}`, text: SECTIONS[key] }),
      items.length
        ? h("ul", { class: "supply-list" }, items.map(renderSupply))
        : h("p", { class: "hint", text: key === "packaging" ? "Nothing here yet. Add labels, boxes or wrapping with “+ Add item”." : "Nothing here yet." }));
  }

  /* ---------- Shopping list ---------- */
  function renderShopping() {
    const box = $("#shopping");
    const rank = (s) => ["out", "low", "replace"].indexOf(stateOf(s));
    const list = supplies.filter(needsBuying).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    const status = h("p", { class: "status", role: "status" });
    const text = [`Shopping list (${dayLabel(manilaDay())})`,
      ...list.map((s) => `• ${s.name} (${[needLabel(s), leftText(s)].filter(Boolean).join(", ")})`)].join("\n");
    const copy = h("button", {
      class: "button small", type: "button", text: "Copy list",
      onclick: async () => {
        try { await navigator.clipboard.writeText(text); setStatus(status, "List copied. Paste it in a message or in your notes."); }
        catch {
          const area = h("textarea", { readOnly: true, rows: list.length + 1, "aria-label": "Shopping list" });
          area.value = text;
          copy.replaceWith(area);
          area.focus(); area.select();
          setStatus(status, "List selected. Copy it from your phone’s menu.");
        }
      },
    });
    box.replaceChildren(
      h("h2", { id: "shopping-title", text: list.length ? `Shopping list (${list.length})` : "Shopping list" }),
      list.length
        ? h("ul", { class: "shopping-list" }, list.map((s) => h("li", {},
          h("span", {}, s.name, leftText(s) ? h("span", { class: "left", text: ` · ${leftText(s)}` }) : null),
          h("span", { class: `need ${stateOf(s)}`, text: needLabel(s) }))))
        : h("p", { class: "hint", text: "Nothing to buy right now. An ingredient shows up here when its amount is 0, or drops to the “Running low at” amount you set under Edit. So does equipment marked Needs replacing." }),
      ...(list.length ? [copy] : []), // replaceChildren would print a bare null as the word "null"
      status);
    box.hidden = false;
  }

  /* ---------- One supply ---------- */
  function renderSupply(s) {
    const equip = isEquipment(s);
    const row = h("li", { class: "card supply" });
    const msg = h("p", { class: "status", role: "status" });
    const saved = h("span", { class: "saved", "aria-live": "polite" });

    // Saves run one after another, so quick taps can't arrive out of order.
    // Each save returns the saved row, so the page shows what was really saved.
    let queue = Promise.resolve();
    const inOrder = (fn) => { queue = queue.then(fn, fn); return queue; };
    async function save(patch) {
      const { data, error } = await db.from("supplies").update(patch).eq("id", s.id).select().single();
      if (error) { setStatus(msg, dbMessage(error), true); return false; }
      Object.assign(s, data);
      setStatus(msg, "");
      return true;
    }

    // Equipment: Good / Needs replacing
    const choices = !equip ? [] : Object.entries(CONDITIONS).map(([value, label]) => h("button", {
      type: "button", class: `choice-button ${value}`, "aria-pressed": String(s.condition === value), text: label, "data-value": value,
      onclick: () => {
        if (row.dataset.state === value) return;
        show(value);
        saved.textContent = "";
        inOrder(async () => {
          if (row.dataset.state !== value) return; // a later tap replaced this one
          if (await save({ condition: value })) saved.textContent = "Saved";
          sync();
        });
      },
    }));
    function show(value) {
      row.dataset.state = value;
      for (const b of choices) b.setAttribute("aria-pressed", String(b.dataset.value === value));
    }

    // Raw materials: how much is left (blank means "not counted")
    let amountRow = null, amountInput = null, unitSel = null, lowNote = null;
    if (!equip) {
      amountInput = h("input", {
        id: `am-${s.id}`, type: "number", inputMode: "decimal", min: "0", step: "any", placeholder: "?",
        value: hasAmount(s) ? String(s.amount) : "",
      });
      unitSel = unitPicker(`un-${s.id}`, s.unit || "g", `Unit for ${s.name}`);
      lowNote = h("span", { class: "low-note" });
      const saveAmount = () => {
        const n = readAmount(amountInput);
        if (Number.isNaN(n)) {
          amountInput.value = hasAmount(s) ? String(s.amount) : "";
          setStatus(msg, "The amount must be a number, for example 500 or 1.5.", true);
          return;
        }
        saved.textContent = "";
        inOrder(async () => {
          if (await save({ amount: n, unit: unitSel.value })) saved.textContent = "Saved";
          sync();
        });
      };
      amountInput.addEventListener("change", saveAmount);
      amountInput.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); amountInput.blur(); } });
      unitSel.addEventListener("change", saveAmount);
      amountRow = h("div", { class: "amount-row" },
        h("label", { for: amountInput.id, text: "Amount left" }), amountInput, unitSel, lowNote);
    }

    // "Out", "Running low", or the amount it will be marked low at
    function showNote() {
      if (!lowNote) return;
      const state = stateOf(s);
      const hasLowAt = s.low_at !== null && s.low_at !== undefined;
      lowNote.className = state === "out" || state === "low" ? `low-note need ${state}` : "low-note";
      lowNote.textContent = state === "out" ? "Out" : state === "low" ? "Running low"
        : hasLowAt ? `Running low at ${amountLabel(s.low_at, s.unit || "g")}` : "";
    }

    // Show the saved state (after a save, or if a save failed).
    function sync() {
      show(stateOf(s));
      showNote();
      if (amountInput) {
        amountInput.value = hasAmount(s) ? String(s.amount) : "";
        if (s.unit) unitSel.value = s.unit;
      }
      renderShopping();
    }
    show(stateOf(s));
    showNote();

    // Equipment: how many (blank means "not counted yet")
    let counter = null;
    if (equip) {
      let timer = 0;
      const count = h("input", {
        id: `sq-${s.id}`, type: "number", inputMode: "numeric", min: "0", max: "999", step: "1",
        value: s.qty ?? "", placeholder: "?", "aria-label": `How many ${s.name}`,
      });
      const setCount = (raw) => {
        if (count.validity.badInput) { count.value = s.qty ?? ""; return; }
        const text = String(raw).trim();
        const n = text === "" ? null : Math.min(999, Math.max(0, Math.round(Number(text) || 0)));
        count.value = n ?? "";
        clearTimeout(timer);
        saved.textContent = "";
        timer = setTimeout(() => inOrder(async () => {
          if (await save({ qty: n })) saved.textContent = "Saved";
          else count.value = s.qty ?? "";
        }), 700);
      };
      count.addEventListener("change", () => setCount(count.value));
      counter = h("div", { class: "counter" },
        h("button", { type: "button", "aria-label": `One less ${s.name}`, text: "−", onclick: () => setCount((Number(count.value) || 0) - 1) }),
        count,
        h("button", { type: "button", "aria-label": `One more ${s.name}`, text: "+", onclick: () => setCount((Number(count.value) || 0) + 1) }));
    }

    const last = lastBought.get(s.id);
    const lastLine = last && h("p", {
      class: "last-bought",
      text: [`Last bought ${dateLabel(last.spent_on)}`,
        last.bought_amount ? amountLabel(last.bought_amount, last.bought_unit) : null,
        peso(last.amount_php), last.supplier].filter(Boolean).join(" · "),
    });

    /* "Bought it": record the purchase as an expense */
    const buy = {
      date: h("input", { id: `bd-${s.id}`, type: "date", value: manilaDay() }),
      amount: h("input", { id: `ba-${s.id}`, type: "number", inputMode: "decimal", min: "0", step: "0.01" }),
      howMuch: !equip && h("input", { id: `bq-${s.id}`, type: "number", inputMode: "decimal", min: "0", step: "any" }),
      howMuchUnit: !equip && unitPicker(`bu-${s.id}`, s.unit || "g", "Unit bought"),
      supplier: h("input", { id: `bs-${s.id}`, maxLength: 120, autocomplete: "off", value: last?.supplier ?? "" }),
      notes: h("input", { id: `bn-${s.id}`, maxLength: 500, autocomplete: "off" }),
    };
    const optional = () => h("span", { class: "optional", text: " (optional)" });
    const field2 = (input, label, isOptional = false) => h("div", {},
      h("label", { for: input.id }, label, isOptional ? optional() : null), input);
    const buySave = h("button", { class: "button primary", type: "submit", text: "Save to expenses" });
    const buyForm = h("form", { class: "inline-form", novalidate: true, hidden: true, "aria-label": `Record buying ${s.name}` },
      h("div", { class: "form-grid" },
        field2(buy.date, "Date"),
        field2(buy.amount, "Amount paid (₱)"),
        !equip && h("div", { class: "wide" },
          h("label", { for: buy.howMuch.id }, "How much did you buy", optional()),
          h("div", { class: "amount-pair" }, buy.howMuch, buy.howMuchUnit)),
        field2(buy.supplier, "Where from", true),
        field2(buy.notes, "Notes", true)),
      h("div", { class: "actions" }, buySave, h("button", { class: "button", type: "button", text: "Cancel", onclick: () => toggle(buyForm, false) })));
    buyForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const raw = buy.amount.value.trim();
      const amount = Math.round(Number(raw) * 100) / 100;
      const howMuch = equip ? null : readAmount(buy.howMuch);
      let problem = "";
      if (!buy.date.value) problem = "Please choose the date.";
      else if (buy.amount.validity.badInput || raw === "" || !(amount >= 0)) problem = "Please enter what you paid, for example 450 or 449.50.";
      else if (Number.isNaN(howMuch) || howMuch === 0) problem = "How much you bought should be a number above 0, or leave it empty.";
      if (problem) { setStatus(msg, problem, true); return; }
      const unit = howMuch === null ? null : buy.howMuchUnit.value;
      buySave.disabled = true;
      setStatus(msg, "Saving…");
      const { error } = await db.from("expenses").insert({
        spent_on: buy.date.value,
        amount_php: amount,
        item: s.name,
        category: expenseCategoryFor(s),
        supplier: buy.supplier.value.trim() || null,
        notes: buy.notes.value.trim() || null,
        supply_id: s.id,
        bought_amount: howMuch,
        bought_unit: unit,
      });
      buySave.disabled = false;
      if (error) { setStatus(msg, dbMessage(error), true); return; }
      salesData = null; // sales totals need re-adding
      const after = equip ? "It’s back to “Good”."
        : howMuch !== null ? `Added ${amountLabel(howMuch, unit)} to what’s left.`
          : "Type in the new amount left when you can.";
      loadSupplies({ message: `Saved ${peso(amount)} for ${s.name} to Expenses. ${after}` });
    });

    /* Edit: rename, move to another section, "running low at", notes, or remove */
    const edit = {
      name: h("input", { id: `en-${s.id}`, maxLength: 80, autocomplete: "off", value: s.name }),
      section: !equip && h("select", { id: `es-${s.id}` },
        Object.entries(SECTIONS).filter(([key]) => key !== "equipment")
          .map(([value, label]) => h("option", { value, text: label, selected: value === s.section }))),
      lowAt: !equip && h("input", { id: `el-${s.id}`, type: "number", inputMode: "decimal", min: "0", step: "any", value: s.low_at ?? "" }),
      notes: h("textarea", { id: `eo-${s.id}`, rows: 2, maxLength: 300 }),
    };
    edit.notes.value = s.notes || "";
    const lowAtUnit = h("span", { class: "unit-text" });
    const editSave = h("button", { class: "button primary", type: "submit", text: "Save changes" });
    const remove = h("button", {
      class: "link-button", type: "button", text: "Remove from list",
      onclick: async () => {
        if (!window.confirm(`Remove “${s.name}” from the list? Past expenses for it are kept.`)) return;
        remove.disabled = true;
        const { error } = await db.from("supplies").delete().eq("id", s.id);
        remove.disabled = false;
        if (error) { setStatus(msg, dbMessage(error), true); return; }
        loadSupplies({ message: `Removed ${s.name}. Its past expenses are kept.` });
      },
    });
    const editForm = h("form", { class: "inline-form", novalidate: true, hidden: true, "aria-label": `Edit ${s.name}` },
      h("div", { class: "form-grid" },
        h("div", { class: "wide" }, h("label", { for: edit.name.id, text: "Name" }), edit.name),
        edit.section && h("div", {}, h("label", { for: edit.section.id, text: "Section" }), edit.section),
        edit.lowAt && h("div", {},
          h("label", { for: edit.lowAt.id }, "Running low at", optional()),
          h("div", { class: "amount-pair" }, edit.lowAt, lowAtUnit)),
        edit.lowAt && h("p", { class: "hint wide form-hint", text: "When the amount left drops to this, it’s marked Running low by itself." }),
        h("div", { class: "wide" }, h("label", { for: edit.notes.id }, "Notes", optional()), edit.notes)),
      h("div", { class: "actions" }, editSave,
        h("button", { class: "button", type: "button", text: "Cancel", onclick: () => toggle(editForm, false) }), remove));
    editForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = edit.name.value.trim().replace(/\s+/g, " ");
      if (!name) { setStatus(msg, "Please enter a name.", true); return; }
      const patch = { name, notes: edit.notes.value.trim() || null };
      if (edit.section) patch.section = edit.section.value;
      if (edit.lowAt) {
        const lowAt = readAmount(edit.lowAt);
        if (Number.isNaN(lowAt)) { setStatus(msg, "“Running low at” must be a number, for example 200, or left empty.", true); return; }
        patch.low_at = lowAt;
        if (lowAt !== null && !s.unit) patch.unit = unitSel.value;
      }
      editSave.disabled = true;
      setStatus(msg, "Saving…");
      const { error } = await db.from("supplies").update(patch).eq("id", s.id);
      editSave.disabled = false;
      if (error) { setStatus(msg, dbMessage(error), true); return; }
      loadSupplies({ message: `Saved changes to ${name}.` });
    });

    const buyOpen = h("button", { class: "button small", type: "button", text: "Bought it", "aria-expanded": "false", onclick: () => toggle(buyForm) });
    const editOpen = h("button", { class: "link-button", type: "button", text: "Edit", "aria-expanded": "false", onclick: () => toggle(editForm) });
    // Show one form at a time under the item.
    function toggle(form, open = form.hidden) {
      for (const [f, button] of [[buyForm, buyOpen], [editForm, editOpen]]) {
        f.hidden = !(open && f === form);
        button.setAttribute("aria-expanded", String(!f.hidden));
      }
      setStatus(msg, "");
      if (!open) return;
      if (!equip) {
        // Amounts must use the item's unit once it has one.
        const unit = s.unit || unitSel.value;
        buy.howMuchUnit.value = unit;
        buy.howMuchUnit.disabled = Boolean(s.unit);
        lowAtUnit.textContent = unit;
      }
      form.querySelector(form === buyForm ? `#ba-${s.id}` : `#en-${s.id}`).focus();
    }

    row.append(...[
      h("div", { class: "supply-head" }, h("h3", { text: s.name }), counter),
      s.notes && h("p", { class: "supply-notes", text: s.notes }),
      amountRow,
      equip && h("div", { class: "choices", role: "group", "aria-label": `Condition of ${s.name}` }, choices),
      lastLine,
      h("div", { class: "supply-actions" }, buyOpen, editOpen, saved),
      buyForm, editForm, msg,
    ].filter(Boolean)); // skip the parts this item doesn't have (no note, never bought)
    return row;
  }

  /* ---------- Add an item ---------- */
  const addForm = $("#supply-add");
  const addOpen = $("#supply-add-open");
  addForm.elements.section.replaceChildren(...Object.entries(SECTIONS).map(([value, label]) => h("option", { value, text: label })));
  addForm.elements.unit.replaceChildren(...UNITS.map((u) => h("option", { value: u, text: u })));
  const showKindFields = () => {
    const equip = addForm.elements.section.value === "equipment";
    addForm.querySelector("[data-equipment-only]").hidden = !equip;
    addForm.querySelector("[data-material-only]").hidden = equip;
  };
  addForm.elements.section.addEventListener("change", showKindFields);

  addOpen.addEventListener("click", () => {
    if (addForm.hidden) {
      addForm.reset();
      showKindFields();
      setStatus($("#supply-add-status"), "");
      addForm.hidden = false;
      addOpen.setAttribute("aria-expanded", "true");
    }
    addForm.elements.name.focus();
  });
  function closeAdd() {
    addForm.hidden = true;
    addOpen.setAttribute("aria-expanded", "false");
    addOpen.focus();
  }
  $("#supply-add-cancel").addEventListener("click", closeAdd);

  addForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $("#supply-add-status");
    const f = addForm.elements;
    const name = f.name.value.trim().replace(/\s+/g, " ");
    const section = f.section.value;
    const equip = section === "equipment";
    const rawQty = f.qty.value.trim();
    const qty = rawQty === "" ? null : Math.round(Number(rawQty));
    const amount = equip ? null : readAmount(f.amount);
    let problem = "";
    if (!name) problem = "Please enter a name.";
    else if (equip && (f.qty.validity.badInput || (qty !== null && !(qty >= 0 && qty <= 999)))) problem = "How many should be a number from 0 to 999.";
    else if (!equip && Number.isNaN(amount)) problem = "The amount must be a number, for example 500 or 1.5.";
    if (problem) { setStatus(status, problem, true); return; }

    const button = addForm.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus(status, "Saving…");
    const { error } = await db.from("supplies").insert(equip
      ? { kind: "equipment", section, name, qty, condition: "good" }
      : { kind: "material", section, name, level: "enough", amount, unit: f.unit.value });
    button.disabled = false;
    if (error) { setStatus(status, dbMessage(error), true); return; }
    closeAdd();
    const after = equip ? "" : amount === 0 ? " It’s marked Out." : amount === null ? " Type in the amount left when you can." : "";
    loadSupplies({ message: `Added ${name} to ${SECTIONS[section]}.${after}` });
  });
}
