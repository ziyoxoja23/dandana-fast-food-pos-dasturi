-- Miqdorlar mingdan bir birlikda (gramm, millilitr, 0.001 dona) butun son.
ALTER TABLE users ADD COLUMN kitchen INTEGER NOT NULL DEFAULT 0;

CREATE TABLE ingredients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  unit TEXT NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 0,
  cost INTEGER NOT NULL DEFAULT 0, -- 1 birlik (kg, l, dona) uchun so'm, o'rtacha
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE recipes (
  product_id INTEGER NOT NULL REFERENCES products(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (product_id, ingredient_id)
);
CREATE TABLE combo_items (
  combo_id INTEGER NOT NULL REFERENCES products(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (combo_id, product_id)
);
CREATE TABLE product_images (product_id INTEGER PRIMARY KEY REFERENCES products(id), data TEXT NOT NULL);
CREATE TABLE stock_moves (
  id INTEGER PRIMARY KEY,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('purchase','writeoff','count')),
  qty INTEGER NOT NULL,
  total INTEGER NOT NULL, -- so'mdagi qiymat
  note TEXT NOT NULL
);
CREATE INDEX stock_moves_at ON stock_moves(at);
CREATE TABLE expenses (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  category TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id)
);
ALTER TABLE cash_moves ADD COLUMN category TEXT NOT NULL DEFAULT '';

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL
);
ALTER TABLE orders ADD COLUMN customer_id INTEGER REFERENCES customers(id);
ALTER TABLE orders ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN courier TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN delivery_fee INTEGER NOT NULL DEFAULT 0; -- subtotal ichida
ALTER TABLE orders ADD COLUMN status TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('new','ready','done'));
ALTER TABLE orders ADD COLUMN ready_at TEXT;
ALTER TABLE orders ADD COLUMN cost INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN usage TEXT NOT NULL DEFAULT '[]'; -- [[masalliq, miqdor]]
ALTER TABLE orders ADD COLUMN restocked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN cost INTEGER NOT NULL DEFAULT 0;
CREATE INDEX orders_customer ON orders(customer_id);
