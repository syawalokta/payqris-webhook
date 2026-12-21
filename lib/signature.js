"use strict";

const crypto = require("crypto");

/**
 * PayQRIS mengirim header X-Signature = HMAC-SHA256(body JSON, WEBHOOK_SECRET)
 * dalam hex. Verifikasi memakai body mentah apa adanya bila tersedia; kalau
 * hanya ada objek hasil parse (mis. platform sudah mem-parse body), objek itu
 * di-stringify ulang, yang menghasilkan teks sama dengan yang dikirim PayQRIS.
 */
function sign(body, secret) {
  const content = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  return crypto.createHmac("sha256", secret).update(content).digest("hex");
}

function verifySignature(body, signature, secret) {
  if (!secret || typeof signature !== "string") return false;
  const given = signature.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = sign(body, secret);
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(given, "hex"));
}

module.exports = { sign, verifySignature };
