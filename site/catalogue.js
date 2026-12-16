// Made by Sahara storefront: soap dialog, 3D bar preview, gentle motion.
// Plain JavaScript, no libraries, works when index.html is opened as a file.

const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
let reduceMotion = motionQuery.matches;
motionQuery.addEventListener?.("change", (event) => { reduceMotion = event.matches; });

/* ---------- Soft reveal as sections scroll into view ---------- */
if (!reduceMotion && "IntersectionObserver" in window) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    }
  }, { rootMargin: "0px 0px -6% 0px", threshold: 0.1 });

  document.documentElement.classList.add("reveal-ready");
  for (const element of document.querySelectorAll("[data-reveal]")) observer.observe(element);
}

/* ---------- Masthead settles into a frosted bar after scrolling ---------- */
const masthead = document.querySelector(".masthead");
if (masthead) {
  const updateMasthead = () => masthead.classList.toggle("is-scrolled", window.scrollY > 12);
  updateMasthead();
  window.addEventListener("scroll", updateMasthead, { passive: true });
}

/* ---------- Product cards tilt toward the pointer (mouse only) ---------- */
for (const photo of document.querySelectorAll(".soap-photo")) {
  let frame = 0;
  photo.addEventListener("pointermove", (event) => {
    if (reduceMotion || !finePointer.matches) return;
    const rect = photo.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      photo.style.setProperty("--tilt-x", `${(-y * 10).toFixed(2)}deg`);
      photo.style.setProperty("--tilt-y", `${(x * 14).toFixed(2)}deg`);
      photo.style.setProperty("--glow-x", `${((x + 0.5) * 100).toFixed(1)}%`);
      photo.style.setProperty("--glow-y", `${((y + 0.5) * 100).toFixed(1)}%`);
    });
  });
  photo.addEventListener("pointerleave", () => {
    cancelAnimationFrame(frame);
    photo.style.removeProperty("--tilt-x");
    photo.style.removeProperty("--tilt-y");
  });
}

/* ---------- Soap dialog ---------- */
const soapDialog = document.querySelector(".soap-dialog");

if (typeof soapDialog?.showModal === "function") {
  const title = soapDialog.querySelector("#soap-title");
  const photo = soapDialog.querySelector(".dialog-image");
  const stage = soapDialog.querySelector("[data-stage]");
  const count = soapDialog.querySelector(".dialog-count");
  const benefits = soapDialog.querySelector(".dialog-benefits");
  const description = soapDialog.querySelector(".dialog-description");
  const qtyValue = soapDialog.querySelector(".qty-value");
  const addButton = soapDialog.querySelector("#add-to-cart");
  const cartStatusText = soapDialog.querySelector(".cart-status-text");
  const viewCartInline = soapDialog.querySelector(".view-cart");
  let qty = 1;
  const viewer = stage && window.createSoapViewer3D
    ? window.createSoapViewer3D(stage, { reduceMotion: () => reduceMotion })
    : null;
  if (viewer) {
    stage.classList.add("has-3d");
    stage.tabIndex = 0;
    stage.setAttribute("role", "img");
  }

  const soaps = [...document.querySelectorAll(".soap")].map((card) => ({
    card,
    slug: card.dataset.soap,
    name: card.querySelector("h3").textContent,
    description: card.querySelector(".soap-description").textContent,
    image: card.querySelector("img"),
    link: card.querySelector(".soap-link"),
    benefits: (card.dataset.benefits || "").split("|").filter(Boolean),
  }));
  let current = 0;
  let selectedLink;

  function fill(index) {
    const soap = soaps[index];
    current = index;
    selectedLink = soap.link;
    title.textContent = soap.name;
    description.textContent = soap.description;
    photo.src = soap.image.src;
    photo.alt = soap.image.alt;
    count.textContent = `${index + 1} of ${soaps.length}`;
    benefits.replaceChildren(...soap.benefits.map((word, i) => {
      const item = document.createElement("li");
      item.textContent = word;
      item.style.setProperty("--i", i);
      return item;
    }));
    qty = 1;
    qtyValue.value = "1";
    cartStatusText.textContent = "";
    viewCartInline.hidden = true;
    applySoldOut(soap);
    viewer?.show(soap.slug, soap.name);
  }

  // Sold-out soaps (from the shop database, see shop.js) can't be added to the cart.
  function applySoldOut(soap) {
    const soldOut = Boolean(window.saharaSoldOut?.has(soap.slug));
    addButton.disabled = soldOut;
    soapDialog.querySelectorAll("[data-qty], .qty-value").forEach((b) => { b.disabled = soldOut; });
    addButton.textContent = soldOut ? "Sold out for now" : "Add to cart";
    if (soldOut) cartStatusText.textContent = "Message us on Instagram to ask when it’s back.";
  }
  document.addEventListener("sahara:availability", () => { if (soapDialog.open) fill(current); });

  function open(index) {
    fill(index);
    soapDialog.classList.remove("is-closing");
    soapDialog.showModal();
    viewer?.play();
  }

  function close() {
    if (!soapDialog.open || soapDialog.classList.contains("is-closing")) return;
    if (reduceMotion) { soapDialog.close(); return; }
    soapDialog.classList.add("is-closing");
    setTimeout(() => soapDialog.close(), 260);
  }

  soaps.forEach((soap, index) => {
    soap.link.setAttribute("aria-haspopup", "dialog");
    soap.link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(index);
    });
    // The photo is a larger tap target for the same action.
    soap.card.querySelector(".soap-photo").addEventListener("click", () => open(index));
    // Start getting the 3D model ready as soon as someone points at or touches a soap.
    const warm = () => window.prepareSoapModel?.(soap.slug).catch(() => {});
    for (const type of ["pointerenter", "touchstart", "focusin"]) soap.card.addEventListener(type, warm, { passive: true, once: true });
  });

  // Get every 3D model ready in the background, one at a time, while the visitor
  // is reading the page, so the soap window opens straight into 3D.
  // Skipped when the visitor has turned on data saving.
  if (window.prepareSoapModel && !navigator.connection?.saveData) {
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
    const queue = soaps.map((s) => s.slug);
    const next = () => {
      const slug = queue.shift();
      if (slug) window.prepareSoapModel(slug).catch(() => {}).finally(() => idle(next));
    };
    window.addEventListener("load", () => idle(next), { once: true });
  }

  for (const button of soapDialog.querySelectorAll("[data-step]")) {
    button.addEventListener("click", () => {
      const next = (current + Number(button.dataset.step) + soaps.length) % soaps.length;
      if (reduceMotion) { fill(next); return; }
      stage.classList.add("is-switching");
      setTimeout(() => {
        fill(next);
        stage.classList.remove("is-switching");
      }, 220);
    });
  }

  soapDialog.querySelector(".dialog-close").addEventListener("click", (event) => {
    event.preventDefault();
    close();
  });
  soapDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  soapDialog.addEventListener("click", (event) => {
    if (event.target !== soapDialog) return;
    const rect = soapDialog.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) close();
  });

  /* ---------- Cart (kept in this browser only; no prices, no payment) ---------- */
  const CART_KEY = "sahara-cart-v1";
  const MAX_QTY = 99; // the most of one soap per order request (the database allows 1 to 99)
  const TOO_MANY = `${MAX_QTY} is the most per soap here. For a bigger order, message us on Instagram.`;
  // A typed amount as a whole number, or null if it isn't a number.
  function readQty(text) {
    const t = String(text).trim();
    if (!/^\d{1,6}$/.test(t)) return null;
    return Number(t);
  }
  const cartDialog = document.querySelector(".cart-dialog");
  const cartList = cartDialog.querySelector(".cart-list");
  const cartEmpty = cartDialog.querySelector(".cart-empty");
  const cartCheckout = cartDialog.querySelector(".cart-checkout");
  const cartMessage = cartDialog.querySelector("#cart-message");
  const cartCopyStatus = cartDialog.querySelector(".cart-copy-status");
  const cartCounts = document.querySelectorAll(".cart-count");
  const sticky = document.querySelector(".sticky-order");
  const reviewOrder = document.querySelector("#review-order");
  const orderInstagram = document.querySelector("#order-instagram");
  const instagramNote = document.querySelector(".order-note");
  const bySlug = Object.fromEntries(soaps.map((s) => [s.slug, s]));
  let cart = {};
  try { cart = JSON.parse(localStorage.getItem(CART_KEY)) || {}; } catch { cart = {}; }
  for (const slug of Object.keys(cart)) if (!bySlug[slug] || !(cart[slug] > 0)) delete cart[slug];

  const total = () => Object.values(cart).reduce((a, b) => a + b, 0);
  function save() { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch { /* private mode: cart lasts this visit */ } }
  function orderMessage() {
    const lines = soaps.filter((s) => cart[s.slug]).map((s) => `• ${s.name} × ${cart[s.slug]}`);
    return `Hi Made by Sahara! I'd like to order:\n${lines.join("\n")}\nCould you confirm availability and share the delivery options and total? Thank you!`;
  }
  function renderCart() {
    const n = total();
    reviewOrder.hidden = n === 0;
    orderInstagram.hidden = n > 0;
    instagramNote.hidden = n > 0;
    cartCounts.forEach((el) => { el.textContent = n; });
    document.documentElement.classList.toggle("has-cart", n > 0);
    if (sticky) sticky.textContent = n > 0 ? `View cart (${n})` : "Message us on Instagram";
    cartEmpty.hidden = n > 0;
    cartCheckout.hidden = n === 0;
    cartList.replaceChildren(...soaps.filter((s) => cart[s.slug]).map((s) => {
      const li = document.createElement("li");
      li.className = "cart-item";
      const img = document.createElement("img");
      img.src = s.image.src; img.alt = ""; img.width = 64; img.height = 60;
      const name = document.createElement("span");
      name.className = "cart-name"; name.textContent = s.name;
      const q = document.createElement("div");
      q.className = "qty"; q.setAttribute("role", "group"); q.setAttribute("aria-label", `${s.name} amount`);
      const minus = Object.assign(document.createElement("button"), { type: "button", className: "qty-btn", textContent: "−" });
      minus.setAttribute("aria-label", `One less ${s.name}`);
      const val = Object.assign(document.createElement("input"), {
        className: "qty-value", type: "number", inputMode: "numeric", min: "1", max: String(MAX_QTY), step: "1", value: String(cart[s.slug]),
      });
      val.setAttribute("aria-label", `How many ${s.name}`);
      // Typed amounts are saved when the person leaves the box or presses Enter.
      // 0 removes the soap; blank or nonsense goes back to the amount before.
      const commit = () => {
        const n = readQty(val.value);
        const keepFocus = document.activeElement === val;
        if (n === null || n < 0) { val.value = String(cart[s.slug]); return; }
        if (n === cart[s.slug]) { val.value = String(n); return; }
        setQty(s.slug, n, keepFocus && n > 0 ? `How many ${s.name}` : null);
        if (n > MAX_QTY) cartCopyStatus.textContent = TOO_MANY;
      };
      val.addEventListener("change", commit);
      val.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); commit(); } });
      const plus = Object.assign(document.createElement("button"), { type: "button", className: "qty-btn", textContent: "+" });
      plus.setAttribute("aria-label", `One more ${s.name}`);
      minus.addEventListener("click", () => setQty(s.slug, cart[s.slug] - 1, `One less ${s.name}`));
      plus.addEventListener("click", () => setQty(s.slug, cart[s.slug] + 1, `One more ${s.name}`));
      q.append(minus, val, plus);
      const remove = Object.assign(document.createElement("button"), { type: "button", className: "text-button cart-remove", textContent: "Remove" });
      remove.setAttribute("aria-label", `Remove ${s.name}`);
      remove.addEventListener("click", () => setQty(s.slug, 0));
      li.append(img, name, q, remove);
      return li;
    }));
    cartMessage.value = n ? orderMessage() : "";
    cartCopyStatus.textContent = "";
  }
  function setQty(slug, value, refocusLabel) {
    const focusWasInList = cartList.contains(document.activeElement);
    if (value > 0) cart[slug] = Math.min(MAX_QTY, value); else delete cart[slug];
    save();
    renderCart();
    // Keep keyboard focus on the same control after re-rendering. If the person
    // had already moved on (tapped somewhere else), leave their focus alone.
    const again = refocusLabel && cartList.querySelector(`[aria-label="${refocusLabel}"]`);
    if (again) again.focus();
    else if (focusWasInList) cartDialog.querySelector(".cart-close").focus();
  }

  // The amount box in the soap window: typing updates the amount; leaving the box
  // tidies it (blank or nonsense goes back to the amount before, more than 99 becomes 99).
  qtyValue.addEventListener("input", () => {
    const n = readQty(qtyValue.value);
    if (n !== null && n >= 1) qty = Math.min(MAX_QTY, n);
  });
  function tidyQty() {
    const n = readQty(qtyValue.value);
    if (n !== null) qty = Math.max(1, Math.min(MAX_QTY, n)); // blank or nonsense keeps the last good amount
    if (n !== null && n > MAX_QTY) cartStatusText.textContent = TOO_MANY;
    qtyValue.value = String(qty);
  }
  qtyValue.addEventListener("change", tidyQty);
  qtyValue.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); tidyQty(); } });

  for (const button of soapDialog.querySelectorAll("[data-qty]")) {
    button.addEventListener("click", () => {
      qty = Math.max(1, Math.min(MAX_QTY, qty + Number(button.dataset.qty)));
      qtyValue.value = String(qty);
    });
  }
  addButton.addEventListener("click", () => {
    tidyQty();
    const soap = soaps[current];
    const before = cart[soap.slug] || 0;
    cart[soap.slug] = Math.min(MAX_QTY, before + qty);
    const added = cart[soap.slug] - before;
    save();
    renderCart();
    cartStatusText.textContent = added < qty
      ? `Your cart now has ${MAX_QTY} ${soap.name}, the most per soap here. For a bigger order, message us on Instagram.`
      : `Added ${qty} ${soap.name} to your cart.`;
    viewCartInline.textContent = `View cart (${total()})`;
    viewCartInline.hidden = false;
    addButton.classList.remove("is-added");
    void addButton.offsetWidth;
    addButton.classList.add("is-added");
  });

  let cartOpener = null;
  function openCart(from) {
    cartOpener = from || document.activeElement;
    renderCart();
    const show = () => { cartDialog.classList.remove("is-closing"); cartDialog.showModal(); };
    if (soapDialog.open) {
      selectedLink = null;
      soapDialog.close();
      cartOpener = document.querySelector(".cart-button");
    }
    show();
  }
  function closeCart() {
    if (!cartDialog.open || cartDialog.classList.contains("is-closing")) return;
    if (reduceMotion) { cartDialog.close(); return; }
    cartDialog.classList.add("is-closing");
    setTimeout(() => cartDialog.close(), 260);
  }
  document.querySelectorAll(".cart-button").forEach((b) => b.addEventListener("click", () => openCart(b)));
  viewCartInline.addEventListener("click", () => openCart());
  reviewOrder.addEventListener("click", () => openCart(reviewOrder));
  sticky?.addEventListener("click", (event) => {
    if (total() === 0) return; // no cart yet: the link opens Instagram
    event.preventDefault();
    openCart(sticky);
  });
  cartDialog.querySelector(".cart-close").addEventListener("click", closeCart);
  cartDialog.addEventListener("cancel", (event) => { event.preventDefault(); closeCart(); });
  cartDialog.addEventListener("click", (event) => {
    if (event.target !== cartDialog) return;
    const r = cartDialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeCart();
  });
  cartDialog.addEventListener("close", () => {
    cartDialog.classList.remove("is-closing");
    if (cartOpener === reviewOrder && reviewOrder.hidden) orderInstagram.focus();
    else cartOpener?.focus?.();
  });
  cartDialog.querySelector(".cart-clear").addEventListener("click", () => {
    cart = {};
    save();
    renderCart();
    cartDialog.querySelector(".cart-close").focus();
  });
  cartDialog.querySelector("#copy-cart").addEventListener("click", async () => {
    const message = cartMessage.value;
    try {
      await navigator.clipboard.writeText(message);
      cartCopyStatus.textContent = "Message copied. Paste it in a DM to @madebysahara.ph.";
    } catch {
      cartMessage.focus();
      cartMessage.select();
      cartCopyStatus.textContent = "The message is selected. You can copy it manually.";
    }
  });
  renderCart();

  // Small doorway for shop.js (order form) to read and empty the cart.
  window.saharaCart = {
    items: () => soaps.filter((s) => cart[s.slug]).map((s) => ({ slug: s.slug, name: s.name, qty: cart[s.slug] })),
    clear: () => { cart = {}; save(); renderCart(); },
    dialog: cartDialog,
  };
  document.dispatchEvent(new Event("sahara:cart-ready"));

  soapDialog.addEventListener("close", () => {
    soapDialog.classList.remove("is-closing");
    viewer?.stop();
    selectedLink?.focus();
  });
}

/* ---------- Instagram strip drifts slowly sideways ---------- */
const strip = document.querySelector(".ig-strip");
if (strip && !reduceMotion) {
  const list = strip.querySelector(".instagram-grid");
  for (const item of [...list.children]) {
    const copy = item.cloneNode(true);
    copy.setAttribute("aria-hidden", "true");
    copy.querySelectorAll("a").forEach((a) => a.setAttribute("tabindex", "-1"));
    list.append(copy);
  }
  strip.classList.add("is-drifting");
}

/* ---------- Sticky "Message us" button on phones ---------- */
const stickyOrder = document.querySelector(".sticky-order");
const heroSection = document.querySelector(".hero");
const orderSection = document.querySelector("#order");
if (stickyOrder && heroSection && orderSection && "IntersectionObserver" in window) {
  let pastHero = false, orderInView = false;
  const update = () => stickyOrder.classList.toggle("is-shown", pastHero && !orderInView);
  new IntersectionObserver(([entry]) => { pastHero = !entry.isIntersecting; update(); }).observe(heroSection);
  new IntersectionObserver(([entry]) => { orderInView = entry.isIntersecting; update(); }, { threshold: 0.2 }).observe(orderSection);
}
