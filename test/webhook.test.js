"use strict";

const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { Readable } = require("stream");

process.env.WEBHOOK_SECRET = "test_secret";
const { sign, verifySignature } = require("../lib/signature");
const { setStore, MemoryStore } = require("../lib/dedupe");
const { createServer } = require("../server");
const handlers = require("../handlers");
const vercelHandler = require("../api/webhook");

const SECRET = "test_secret";
const original = { ...handlers };
const realFetch = global.fetch;
let server;
let base;
let paid;

function payload(extra = {}) {
  return {
    event: "payment.paid",
    merchant_name: "Toko Kopi",
    invoice_id: "INV-20261221-000001",
    reference_id: "REF-1",
    merchant_reference_id: "ORDER-9",
    amount: 50000,
    unique_code: 321,
    pay_amount: 50321,
    fee_amount: 350,
    net_amount: 49971,
    status: "paid",
    created_at: "2026-12-21T01:00:00.000Z",
    paid_at: "2026-12-21T01:01:00.000Z",
    expired_at: "2026-12-21T01:15:00.000Z",
    ...extra,
  };
}

// Kirim seperti PayQRIS: body = JSON.stringify(payload), X-Signature = HMAC hex.
function post(path, body, { signature, event = "payment.paid", chunks = null } = {}) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const buf = Buffer.from(raw, "utf8");
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${base}${path}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": buf.length,
          "X-Event": event,
          "X-Signature": signature ?? sign(raw, SECRET),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null }));
      },
    );
    req.on("error", reject);
    if (chunks) {
      // Potong di byte tertentu (mis. di tengah emoji) untuk menguji gabungan chunk.
      let at = 0;
      for (const n of chunks) {
        req.write(buf.subarray(at, at + n));
        at += n;
      }
      req.end(buf.subarray(at));
    } else req.end(buf);
  });
}

const get = (path) =>
  new Promise((resolve, reject) =>
    http
      .get(`${base}${path}`, (res) => {
        let d = "";
        res.on("data", (c) => (d += c));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(d) }));
      })
      .on("error", reject),
  );

beforeEach(async () => {
  setStore(new MemoryStore());
  paid = [];
  handlers.onPaymentPaid = async (d) => paid.push(d.invoice_id);
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
  delete process.env.FORWARD_URL;
  process.env.WEBHOOK_SECRET = SECRET;
  server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  Object.assign(handlers, original);
  global.fetch = realFetch;
  await new Promise((r) => server.close(r));
});

test("signature: cocok dari body mentah maupun objek, ditolak kalau salah/diubah", () => {
  const p = payload();
  const raw = JSON.stringify(p);
  const sig = sign(raw, SECRET);
  assert.equal(verifySignature(raw, sig, SECRET), true);
  assert.equal(verifySignature(p, sig, SECRET), true);
  assert.equal(verifySignature(raw, sig.toUpperCase(), SECRET), true);
  assert.equal(verifySignature(raw, "abc", SECRET), false);
  assert.equal(verifySignature(raw, "z".repeat(64), SECRET), false);
  assert.equal(verifySignature(JSON.stringify({ ...p, amount: 1 }), sig, SECRET), false);
  assert.equal(verifySignature(raw, sig, "secret_lain"), false);
  assert.equal(verifySignature(raw, undefined, SECRET), false);
});

test("server: payment.paid diproses sekali, kiriman ulang dianggap duplikat", async () => {
  const p = payload();
  const r1 = await post("/api/webhook", p);
  assert.equal(r1.status, 200);
  assert.equal(r1.body.success, true);
  const r2 = await post("/api/webhook", p);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.duplicate, true);
  assert.deepEqual(paid, [p.invoice_id]);
  // Event lain untuk invoice yang sama tetap diproses.
  const r3 = await post("/", payload({ event: "payment.expired", status: "expired" }), { event: "payment.expired" });
  assert.equal(r3.status, 200);
  assert.equal(r3.body.duplicate, undefined);
});

test("server: signature salah 401, body bukan JSON 400, path lain 404, health 200", async () => {
  assert.equal((await post("/api/webhook", payload(), { signature: "0".repeat(64) })).status, 401);
  assert.equal((await post("/api/webhook", "bukan json", { signature: sign("bukan json", SECRET) })).status, 400);
  assert.equal((await post("/lain", payload())).status, 404);
  assert.deepEqual((await get("/health")).body, { ok: true });
  const info = await get("/api/webhook");
  assert.equal(info.status, 200);
  assert.equal(info.body.configured, true);
  assert.deepEqual(paid, []);
});

test("server: karakter multi-byte yang terpotong antar chunk tidak merusak signature", async () => {
  const p = payload({ merchant_name: "Kedai ☕ Señor 😀" });
  const raw = JSON.stringify(p);
  const emojiAt = Buffer.from(raw.slice(0, raw.indexOf("😀")), "utf8").length;
  const r = await post("/api/webhook", p, { chunks: [emojiAt + 1, 2] });
  assert.equal(r.status, 200);
  assert.deepEqual(paid, [p.invoice_id]);
});

test("server: body terlalu besar ditolak 413", async () => {
  const r = await post("/api/webhook", payload({ merchant_name: "x".repeat(70 * 1024) }));
  assert.equal(r.status, 413);
  assert.deepEqual(paid, []);
});

test("server: secret belum diisi membalas 500 tanpa memproses", async () => {
  delete process.env.WEBHOOK_SECRET;
  const r = await post("/api/webhook", payload());
  assert.equal(r.status, 500);
  assert.deepEqual(paid, []);
});

test("handler gagal: balas 500 dan kiriman ulang diproses lagi", async () => {
  let n = 0;
  handlers.onPaymentPaid = async () => {
    n += 1;
    if (n === 1) throw new Error("db mati");
  };
  const p = payload();
  const r1 = await post("/api/webhook", p);
  assert.equal(r1.status, 500);
  assert.equal(r1.body.error, "Gagal memproses event"); // detail error tidak dibocorkan
  const r2 = await post("/api/webhook", p);
  assert.equal(r2.status, 200);
  assert.equal(n, 2);
});

test("webhook.test selalu diproses (tidak dianggap duplikat)", async () => {
  let tests = 0;
  handlers.onWebhookTest = async () => (tests += 1);
  const t = { event: "webhook.test", merchant_name: "Toko", invoice_id: "TEST-WEBHOOK", status: "test" };
  await post("/api/webhook", t, { event: "webhook.test" });
  await post("/api/webhook", t, { event: "webhook.test" });
  assert.equal(tests, 2);
});

test("telegram: HTML ter-escape, gagal Telegram tidak menggagalkan webhook", async () => {
  process.env.TELEGRAM_BOT_TOKEN = "123:abc";
  process.env.TELEGRAM_CHAT_ID = "-100";
  const sent = [];
  global.fetch = async (url, opts) => {
    sent.push({ url, body: JSON.parse(opts.body) });
    return { ok: false, status: 400, json: async () => ({ description: "Bad Request" }) };
  };
  const r = await post("/api/webhook", payload({ merchant_name: "Toko_<b>&*Kopi*" }));
  assert.equal(r.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.parse_mode, "HTML");
  assert.match(sent[0].body.text, /Toko_&lt;b&gt;&amp;\*Kopi\*/);
  assert.match(sent[0].body.text, /Rp\s?50\.321/);
  assert.match(sent[0].body.text, /Diterima: Rp\s?49\.971/);
});

test("forward: body & signature asli diteruskan, timeout tidak menggagalkan webhook", async () => {
  process.env.FORWARD_URL = "https://internal.example/cb";
  process.env.OUTBOUND_TIMEOUT_MS = "50";
  const calls = [];
  global.fetch = (url, opts) => {
    calls.push({ url, opts });
    return new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(opts.signal.reason)));
  };
  const p = payload();
  const raw = JSON.stringify(p);
  const started = Date.now();
  const r = await post("/api/webhook", p);
  delete process.env.OUTBOUND_TIMEOUT_MS;
  assert.equal(r.status, 200);
  assert.ok(Date.now() - started < 2000);
  assert.equal(calls[0].url, "https://internal.example/cb");
  assert.equal(calls[0].opts.body, raw);
  assert.equal(calls[0].opts.headers["X-Signature"], sign(raw, SECRET));
});

test("vercel: handler membaca body mentah dari stream", async () => {
  const p = payload({ invoice_id: "INV-VERCEL" });
  const raw = JSON.stringify(p);
  const req = Readable.from([Buffer.from(raw)]);
  Object.assign(req, { method: "POST", headers: { "x-event": "payment.paid", "x-signature": sign(raw, SECRET) } });
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
  await vercelHandler(req, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(paid, ["INV-VERCEL"]);

  // Platform yang sudah mem-parse body: tetap bisa diverifikasi.
  const done = Readable.from([]);
  done.resume();
  await new Promise((r) => done.on("end", r));
  const p2 = payload({ invoice_id: "INV-PARSED" });
  Object.assign(done, { method: "POST", body: p2, headers: { "x-event": "payment.paid", "x-signature": sign(p2, SECRET) } });
  const res2 = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
  await vercelHandler(done, res2);
  assert.equal(res2.statusCode, 200);
  assert.deepEqual(paid, ["INV-VERCEL", "INV-PARSED"]);
});

test("vercel: server.js yang di-import mengekspor fungsi (req, res)", async () => {
  // Preset "Node" di Vercel meng-import server.js dan memanggil ekspornya.
  const exported = require("../server");
  assert.equal(typeof exported, "function");
  const srv = require("node:http").createServer(exported);
  await new Promise((r) => srv.listen(0, r));
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, "online");
  } finally {
    srv.close();
  }
});
