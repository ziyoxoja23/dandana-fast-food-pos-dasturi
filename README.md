# Dandana POS 3.1: fast food tizimi

Rust server (axum) + SQLite + React, Tauri desktop oynasi ichida. Internet kerak emas.

> TZ fayli olinmagan: dastur odatdagi fast food kassasi talablari bo'yicha yozilgan. Taxminlar quyida.

## Imkoniyatlar
- **Kassa:** rasmli menyu, kombo, o'lcham va qo'shimchalar, zalda / olib ketish / yetkazish, izoh, chegirma, kutishdagi cheklar, naqd / karta / QR / aralash to'lov
- **Oshxona ekrani:** yangi -> tayyor -> topshirildi, kutish vaqti, ovozli signal; mijozlar uchun navbat tablosi
- **Mijozlar va yetkazish:** telefon bo'yicha topish, manzil, kuryer, yetkazish narxi
- **Ombor:** kirim, hisobdan chiqarish, sanash; retsept bo'yicha har sotuvda avtomatik kamayadi; kam qolganda ogohlantiradi
- **Xarajat va foyda:** sof tushum - tannarx - ombor yo'qotishi - xarajat
- **Hisobot:** kun, soat, taom, kassir va buyurtma turi bo'yicha; Excel ochadigan CSV
- **Smena:** ochish, naqd kirim/chiqim, yopish va farq; yopilganda avtomatik zaxira (oxirgi 60 ta)
- **Xodimlar:** administrator, kassir, oshpaz (faqat oshxona ekrani); 5 ta xato PIN = 1 daqiqa blok
- **Printer:** chek va oshxona printeri (ESC/POS, tarmoq, 9100-port), pul qutisi; yoki oddiy Windows printeri
- **Mahalliy tarmoq:** Sozlamalarda yoqilsa, oshxona plansheti shu Wi-Fi orqali ochadi (aloqa shifrlanmagan)

## Ishga tushirish
Kerak: Rust, Node.js 22+; Windows'da Visual Studio Build Tools (C++).

    npm run setup
    npm run server     # brauzerda http://127.0.0.1:8793
    npm run desktop    # o'rnatgich: target/release/bundle/nsis/
    npm run test       # avval web/dist kerak: npm --prefix web run build

Ma'lumotlar: Windows'da `%LOCALAPPDATA%\DandanaPOS3\dandana.db`, zaxiralar yonidagi `backups` papkasida.
Tiklash: dasturni yoping, `dandana.db`, `dandana.db-wal`, `dandana.db-shm` fayllarini boshqa joyga ko'chiring,
kerakli zaxirani `dandana.db` nomi bilan qo'ying. Papkani `DANDANA_DATA` o'zgaruvchisi bilan almashtirish mumkin.

## Taxminlar (TZ bilan solishtirilsin)
- Chek raqami har smenada 1 dan boshlanadi.
- Server odatda faqat 127.0.0.1 da tinglaydi; mahalliy tarmoq sozlamada yoqiladi.
- Qoldiq manfiy bo'lishi mumkin: ombor yuritilmagani sotuvni to'xtatmaydi.
- "Katta" kabi tanlovlar masalliq sarfini o'zgartirmaydi; kerak bo'lsa alohida taom qiling.
- Tannarx o'rtacha tortilgan narxda. Masalliq xaridi va inkassatsiya foydadan ayirilmaydi.
- Kassir chegirmasi ko'pi bilan 10% (sozlanadi), administratorda cheklov yo'q.
- Kassir kutilgan naqdni faqat smena yopilgach ko'radi.
- Qaytarish faqat butun chek uchun, pul asl to'lov turlariga qaytadi deb hisoblanadi.
- Karta va QR to'lov faqat qayd etiladi: terminal, Click yoki Payme bilan ulanish yo'q.

## Hali yo'q
Fiskal chek (soliq), filiallar, karta terminali / Click / Payme bilan ulanish,
Google Sheets/Drive sinxronlash, 2.0 bazasidan ma'lumot ko'chirish.

## Sayt varianti
`npm --prefix web run build:site` natijasi (`web/dist-site`) claude.ai sahifasi sifatida joylanadi: server o'rnida `web/src/site.ts`,
ma'lumot sahifaning `db` bazasida. Printer, pul qutisi va fayl zaxirasi yo'q; desktop bazasi bilan bog'lanmagan.
PIN bu yerda faqat rollarni ajratadi: asosiy himoya sahifani kimga ulashganingiz.

## Tuzilishi
`server/` API va baza · `web/` interfeys · `src-tauri/` desktop oyna. Pul butun so'mda (INTEGER) saqlanadi.
