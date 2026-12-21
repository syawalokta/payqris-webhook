# PayQRIS Webhook Receiver

Server penerima webhook untuk [PayQRIS](https://payqris.id). Memverifikasi signature, menolak event duplikat, lalu menjalankan logika aplikasi Anda di `handlers.js`. Bisa dijalankan di **Vercel**, **Railway**, **VPS**, **Docker**, atau **lokal**.

- Dokumentasi webhook: https://payqris.id/docs#webhooks
- Dashboard merchant: https://payqris.id/dashboard

## Fitur

- Verifikasi `X-Signature` (HMAC-SHA256) dari body mentah yang dikirim PayQRIS.
- Event duplikat tidak diproses dua kali (PayQRIS mengirim ulang sampai 4 kali bila tidak mendapat balasan 2xx dalam 10 detik).
- Kalau logika aplikasi gagal, receiver membalas 500 supaya PayQRIS mengirim ulang.
- Notifikasi Telegram (opsional) dan forward ke backend lain (opsional), dengan batas waktu supaya balasan ke PayQRIS tidak terlambat.
- Batas ukuran body 64 KB, endpoint `/health` untuk health check.
- Tanpa dependensi selain `dotenv` (opsional). Butuh Node.js 18 ke atas.

## Struktur

```text
api/webhook.js        Fungsi Vercel
server.js             Server Node (VPS, Railway, Docker, lokal)
handlers.js           Tempat logika aplikasi Anda
lib/                  Inti receiver (signature, duplikat, notifikasi)
railway.json          Konfigurasi Railway
Dockerfile            Image Docker
ecosystem.config.js   Konfigurasi PM2
vercel.json           Routing Vercel
test/                 Test otomatis (npm test)
```

## Konfigurasi

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `WEBHOOK_SECRET` | Ya | Webhook Secret dari dashboard PayQRIS (menu Webhook) |
| `PORT` | – | Port server (default 3000). Railway mengisinya otomatis |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | – | Kirim notifikasi Telegram saat pembayaran lunas |
| `FORWARD_URL` | – | Teruskan webhook (body dan signature asli) ke URL lain |
| `OUTBOUND_TIMEOUT_MS` | – | Batas waktu kirim ke Telegram/forward, default 4000 |
| `DEDUPE_TTL_HOURS` | – | Lama event diingat untuk menolak duplikat, default 24 |

## Deploy

URL webhook yang diterima: `/api/webhook`, `/webhook`, atau `/` (domain saja). PayQRIS hanya mengirim ke URL **HTTPS** publik.

### Vercel

1. Push repo ini ke GitHub, lalu di Vercel pilih **Add New Project** dan import repo-nya.
2. Isi environment variable (minimal `WEBHOOK_SECRET`), lalu **Deploy**.
3. URL webhook: `https://nama-project.vercel.app/api/webhook`.

### Railway

1. Di Railway pilih **New Project → Deploy from GitHub repo** dan pilih repo ini.
2. Buka tab **Variables**, isi `WEBHOOK_SECRET` (dan variabel opsional bila perlu). `PORT` tidak perlu diisi.
3. Buka **Settings → Networking → Generate Domain**.
4. URL webhook: `https://nama-app.up.railway.app/api/webhook`.

`railway.json` sudah mengatur perintah start (`node server.js`) dan health check ke `/health`.

### VPS

```bash
git clone https://github.com/syawalokta/payqris-webhook.git
cd payqris-webhook
npm install --omit=dev
cp .env.example .env    # isi WEBHOOK_SECRET
npm i -g pm2
pm2 start ecosystem.config.js
pm2 save && pm2 startup  # jalan otomatis setelah reboot
```

Pasang HTTPS di depannya dengan reverse proxy, misalnya Caddy (sertifikat otomatis):

```text
webhook.domain-anda.com {
  reverse_proxy 127.0.0.1:3000
}
```

atau Nginx:

```nginx
server {
  server_name webhook.domain-anda.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
  }
}
```

lalu `certbot --nginx -d webhook.domain-anda.com`. URL webhook: `https://webhook.domain-anda.com/api/webhook`.

### Docker

```bash
docker build -t payqris-webhook .
docker run -d --name payqris-webhook --restart unless-stopped \
  -p 3000:3000 --env-file .env payqris-webhook
```

### Lokal

```bash
npm install
cp .env.example .env    # isi WEBHOOK_SECRET
npm run dev
```

Server jalan di `http://localhost:3000`. Karena PayQRIS butuh HTTPS publik, buka lewat tunnel, misalnya `cloudflared tunnel --url http://localhost:3000` atau `ngrok http 3000`, lalu pakai URL HTTPS-nya + `/api/webhook`.

## Hubungkan ke PayQRIS

1. Buka dashboard PayQRIS, menu **Webhook**.
2. Aktifkan webhook dan isi **Webhook URL** dengan URL dari langkah deploy.
3. Salin **Webhook Secret** ke variabel `WEBHOOK_SECRET`, lalu restart/redeploy.
4. Klik **Kirim Tes Webhook**. Hasilnya harus `HTTP 200`.

## Logika aplikasi

Tulis kode Anda di `handlers.js`:

```js
async function onPaymentPaid(data) {
  // Tandai lunas hanya kalau belum lunas, lalu beri produk/saldo
  // hanya kalau ada baris yang berubah.
  const updated = await db.query(
    "UPDATE orders SET status = 'PAID' WHERE invoice_id = $1 AND status <> 'PAID'",
    [data.invoice_id],
  );
  if (updated.rowCount) await kirimProduk(data.merchant_reference_id);
}
```

- **Buat logika aman dipanggil dua kali.** Receiver sudah menolak duplikat, tapi catatannya disimpan di memori. Di Vercel (serverless) dan saat server restart, catatan itu bisa hilang. Pengecekan status di database seperti contoh di atas adalah pengaman yang sebenarnya.
- Kalau fungsi melempar error, receiver membalas 500 dan PayQRIS mengirim ulang nanti.
- Jalankan VPS/PM2 dengan **satu proses** (`instances: 1`) supaya pencegah duplikat bawaan bekerja. Untuk banyak instance, pasang store bersama lewat `require("./lib/dedupe").setStore(...)` (objek dengan `begin`, `finish`, `release`).

Event yang ditangani: `payment.paid`, `payment.pending`, `payment.expired`, `payment.failed`, `payment.cancelled`, `webhook.test`.

## Balasan ke PayQRIS

| Status | Arti |
| --- | --- |
| 200 | Diproses, atau duplikat yang sudah diproses (`"duplicate": true`) |
| 400 | Body bukan JSON |
| 401 | Signature tidak valid |
| 409 | Event yang sama sedang diproses; PayQRIS akan mencoba lagi |
| 413 | Body lebih dari 64 KB |
| 500 | `WEBHOOK_SECRET` belum diisi, atau logika aplikasi gagal |

## Contoh payload (`payment.paid`)

Header: `Content-Type: application/json`, `X-Event: payment.paid`, `X-Signature: <hmac-sha256 hex>`.

```json
{
  "event": "payment.paid",
  "merchant_name": "Toko Anda",
  "invoice_id": "INV-20261221-482913",
  "reference_id": "REF-20261221-118204",
  "merchant_reference_id": "ORDER-10023",
  "amount": 50000,
  "unique_code": 142,
  "pay_amount": 50142,
  "fee_amount": 351,
  "net_amount": 49791,
  "status": "paid",
  "created_at": "2026-12-21T01:15:00.000Z",
  "paid_at": "2026-12-21T01:16:20.000Z",
  "expired_at": "2026-12-21T01:30:00.000Z"
}
```

## Test

```bash
npm test
```

## Lisensi

MIT
