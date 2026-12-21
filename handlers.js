"use strict";

// Tulis logika aplikasi Anda di sini (update database, tambah saldo user bot,
// kirim produk, dll). Signature sudah diverifikasi sebelum fungsi ini dipanggil.
//
// PENTING: buat logika ini aman dipanggil lebih dari sekali untuk invoice yang
// sama. Receiver sudah menolak event duplikat, tapi di serverless (Vercel)
// atau saat server restart catatan itu bisa hilang. Contoh aman:
//   UPDATE orders SET status = 'PAID' WHERE invoice_id = ? AND status <> 'PAID'
// lalu beri saldo/produk hanya kalau ada baris yang berubah.
//
// Kalau fungsi melempar error, receiver membalas 500 dan PayQRIS akan
// mengirim ulang webhook-nya nanti.

const { formatRupiah } = require("./lib/notify");

/** payment.paid: pembayaran lunas. */
async function onPaymentPaid(data) {
  console.log(`[PAID] ${data.invoice_id} lunas ${formatRupiah(data.pay_amount)}`);
  // await db.orders.markPaid(data.invoice_id);
}

/** payment.pending: invoice dibuat, menunggu pembayaran. */
async function onPaymentPending(data) {
  console.log(`[PENDING] ${data.invoice_id} menunggu pembayaran`);
}

/** payment.expired: invoice kedaluwarsa. */
async function onPaymentExpired(data) {
  console.log(`[EXPIRED] ${data.invoice_id} kedaluwarsa`);
}

/** payment.failed / payment.cancelled: invoice gagal atau dibatalkan. */
async function onPaymentFailed(data) {
  console.log(`[FAILED] ${data.invoice_id} ${data.status || "gagal"}`);
}

/** webhook.test: tombol "Kirim Tes Webhook" di dashboard PayQRIS. */
async function onWebhookTest(data) {
  console.log(`[TEST] Tes webhook dari ${data.merchant_name || "PayQRIS"} diterima`);
}

module.exports = { onPaymentPaid, onPaymentPending, onPaymentExpired, onPaymentFailed, onWebhookTest };
