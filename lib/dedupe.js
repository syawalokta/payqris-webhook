"use strict";

// Pencegah event diproses dua kali. PayQRIS mengirim ulang webhook (sampai
// 4 kali) bila tidak menerima balasan 2xx dalam 10 detik, jadi event yang
// sama bisa datang lagi walau sebenarnya sudah diproses.
//
// Penyimpanan bawaan ada di memori: cukup untuk satu proses (VPS, Railway
// satu instance, lokal). Di serverless (Vercel) memori tidak bertahan antar
// cold start, jadi logika bisnis di handlers.js tetap harus aman dipanggil
// dua kali (cek status pesanan di database sebelum memberi saldo/produk).
// Untuk penyimpanan bersama, ganti store lewat setStore().

class MemoryStore {
  constructor() {
    this.map = new Map();
  }
  _sweep(now) {
    if (this.map.size < 5000) return;
    for (const [k, v] of this.map) if (v.until <= now) this.map.delete(k);
  }
  /** "new" | "processing" | "done" */
  async begin(key, ttlMs) {
    const now = Date.now();
    this._sweep(now);
    const hit = this.map.get(key);
    if (hit && hit.until > now) return hit.state;
    // Klaim sementara selama diproses (maks. 60 detik).
    this.map.set(key, { state: "processing", until: now + 60 * 1000 });
    return "new";
  }
  async finish(key, ttlMs) {
    this.map.set(key, { state: "done", until: Date.now() + ttlMs });
  }
  async release(key) {
    this.map.delete(key);
  }
}

let store = new MemoryStore();

function setStore(custom) {
  for (const fn of ["begin", "finish", "release"])
    if (typeof custom?.[fn] !== "function") throw new Error(`Store dedupe wajib punya fungsi ${fn}()`);
  store = custom;
}

const getStore = () => store;

module.exports = { MemoryStore, setStore, getStore };
