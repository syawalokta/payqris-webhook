"use strict";

const { config } = require("./config");

/** Baca body mentah sebagai utf8, dengan batas ukuran. */
function readBody(req, limit = config().maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on("data", (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(Object.assign(new Error("Body terlalu besar"), { status: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      // Gabung Buffer dulu baru decode, supaya karakter multi-byte yang
      // terpotong di antara chunk tidak rusak.
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

module.exports = { readBody };
