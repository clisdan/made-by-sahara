# Made by Sahara: handmade soap shop

The website for **Made by Sahara**, a small handmade soap shop in the Philippines
([@madebysahara.ph](https://www.instagram.com/madebysahara.ph/) on Instagram).

Customers browse nine soaps, turn each bar around in 3D, add soaps to a cart and
send an order request. The shop owner manages orders and stock in a private,
password-protected dashboard.

## Features

**Storefront**
- Catalogue of nine soaps with real shop photos.
- 3D preview of each hand-cut bar that you can drag or turn with the arrow keys,
  drawn on a plain 2D canvas with no 3D library.
- Cart that is saved between visits. Amounts can be typed in or changed with + and −.
- Order request form that saves straight to the database. No payment is taken
  online: the shop replies to confirm availability, delivery and the total.
- Instagram fallback: the cart builds a message to copy and send by DM.
- Calm, gentle motion that turns off when the visitor has asked for reduced motion.
- Works on phones, keyboard-friendly, and labelled for screen readers.

**Owner dashboard** (`site/admin/`)
- Email and password sign-in for admins only.
- Order list with filters (to do, shipped, done, cancelled) and a status flow:
  new → confirmed → paid → shipped → done.
- Delivery fee and private notes for each order, plus a ready-to-copy reply message
  for the customer.
- Stock counter for each soap, saved automatically. Stock goes down when an order
  is confirmed and back up if it is cancelled.
- Records Instagram and in-person orders too, so stock and sales stay complete.
- Payment details (method, amount, date, reference) and delivery tracking
  (courier, tracking number, date shipped), with the balance still due.
- Sales summary for each month: soap sales, delivery fees, expenses, profit,
  best sellers, where orders came from, and returning customers.
- Expense log, plus CSV downloads of orders and expenses for bookkeeping.
- Each soap's price is saved on the order when it's confirmed, so later price
  changes don't rewrite past sales.
- Supplies list of raw materials and equipment. Each raw material has the
  amount left (g, kg, ml, L or pcs). An amount of 0 marks it out, and an
  optional "running low at" amount marks it running low. Equipment has a count
  and a "needs replacing" flag. Anything low, out or worn appears on a shopping list that can be copied.
- "Bought it" records the purchase as an expense linked to the item, adds the
  amount bought to what's left, and shows when, where and for how much it was
  last bought.
- Built phone-first for an older owner who uses large text: a menu with icons
  fixed at the bottom of the screen, tap areas of at least 48 px, no text under
  14 px, and status labels that use a word as well as a colour. The layout is
  checked on screens from 280 px wide up to a desktop, with text enlarged by 30%.

## How it's built

| Part | Technology |
|---|---|
| Website | Plain HTML, CSS and JavaScript, with no framework and no build step |
| Database and logins | [Supabase](https://supabase.com) (PostgreSQL + Auth) |
| Hosting | Cloudflare Workers (static assets), deployed from GitHub |

```
site/              the website (this folder is what gets published)
  index.html       storefront
  catalogue.js     motion, product window, cart
  soap-model.js    3D soap renderer (2D canvas)
  shop.js          order form, talks to the database
  shop-config.js   public database address and publishable key
  admin/           owner dashboard
  assets/          photos, soap models, logo, fonts
supabase/          SQL that builds the database
  01_setup.sql     tables, security rules, stock logic
  02_add_admins.sql
  03_test_order.sql
  04_business_tools.sql  payments, delivery, order sources, expenses
  05_supplies.sql        raw materials and equipment, linked to expenses
  06_supply_amounts.sql  amounts left and amounts bought
```

## Security design

The website talks to the database directly from the browser, so the database
itself enforces every rule:

- **Row Level Security** is on for every table. Visitors can't read any table.
- Visitors can do only two things, through locked-down database functions:
  `place_order` (send an order request, with checks on every field and a limit
  on how many requests can arrive at once) and `soap_availability` (in stock or
  not, with no numbers and no prices).
- Only signed-in users listed in the `admins` table can read orders, record
  sales, expenses and supplies, or change stock. Public sign-up is turned off.
- Orders typed in by the shop go through `admin_add_order`, which checks that
  the person is an admin and saves the whole order or nothing at all.
- The site contains only the **publishable** key, which is meant to be public.
  Secret keys are never stored in this repository.
- Stock changes happen in database triggers, so the counts stay correct no
  matter which screen changes an order.

## Run it locally

Open `site/index.html` in a browser. If `site/shop-config.js` is left empty, the
shop still works, using the Instagram message route only.

To connect your own database, create a Supabase project, run the files in
`supabase/` in order in the SQL Editor, and put your project URL and publishable
key in `site/shop-config.js`.

## Content rules

- Real shop photos only, with no AI-generated or stock images.
- Only verified product facts, with no medical claims.
- No prices on the public site.

Fonts: Fraunces and DM Sans (SIL Open Font License, included in `site/assets/fonts/`).
