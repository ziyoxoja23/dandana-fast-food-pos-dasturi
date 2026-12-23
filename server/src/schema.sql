-- Barcha pul qiymatlari butun so'mda saqlanadi.
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin','cashier')),
  pin_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- min_sel=1,max_sel=1: majburiy bitta tanlov (o'lcham); min_sel=0: ixtiyoriy qo'shimchalar.
CREATE TABLE modifier_groups (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  min_sel INTEGER NOT NULL CHECK (min_sel >= 0),
  max_sel INTEGER NOT NULL CHECK (max_sel >= 1 AND max_sel >= min_sel)
);
CREATE TABLE modifiers (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0)
);

CREATE TABLE shifts (
  id INTEGER PRIMARY KEY,
  opened_by INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL,
  opening_cash INTEGER NOT NULL CHECK (opening_cash >= 0),
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  expected_cash INTEGER,
  counted_cash INTEGER
);
-- Bir vaqtda faqat bitta ochiq smena.
CREATE UNIQUE INDEX one_open_shift ON shifts ((closed_at IS NULL)) WHERE closed_at IS NULL;

CREATE TABLE cash_moves (
  id INTEGER PRIMARY KEY,
  shift_id INTEGER NOT NULL REFERENCES shifts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0), -- musbat: kirim, manfiy: chiqim
  note TEXT NOT NULL
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  shift_id INTEGER NOT NULL REFERENCES shifts(id),
  number INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hall','takeaway','delivery')),
  note TEXT NOT NULL,
  cashier_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  discount INTEGER NOT NULL,
  total INTEGER NOT NULL,
  cash INTEGER NOT NULL,
  card INTEGER NOT NULL,
  qr INTEGER NOT NULL,
  cash_given INTEGER NOT NULL,
  refunded_at TEXT,
  refund_shift_id INTEGER REFERENCES shifts(id),
  refund_by INTEGER REFERENCES users(id),
  refund_reason TEXT,
  UNIQUE (shift_id, number),
  CHECK (cash + card + qr = total AND total = subtotal - discount)
);
CREATE INDEX orders_created ON orders(created_at);
CREATE INDEX orders_refunded ON orders(refunded_at);

-- Nom va narx sotuv paytidagi holatida nusxalanadi: menyu o'zgarsa eski cheklar o'zgarmaydi.
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  mods TEXT NOT NULL, -- JSON: [{name, price}]
  unit_price INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  total INTEGER NOT NULL
);
CREATE INDEX items_order ON order_items(order_id);
