// Reads the certificate a mail server presents, without trusting or rejecting it, so an expired one
// is reported with its date instead of as a bare connection error.
//
// 993 (IMAPS) and 465 (SMTPS) both start with TLS straight away, so a plain TLS connect is enough.

import tls from "node:tls";

/** "mail.x.com:993,mail.x.com:465" → [{ host, port }]. */
export function parseMailHosts(list) {
  return String(list ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [host, port] = entry.split(":");
      return { host, port: Number(port) || 993 };
    });
}

export function readCert({ host, port }, timeoutMs = 15_000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({ host, port, ...value });
    };
    // rejectUnauthorized:false only so an expired or wrong certificate can still be read and dated.
    // Nothing is sent over this connection; it is closed as soon as the certificate is in hand.
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate();
      if (!cert || !cert.valid_to) return finish({ error: "no certificate presented" });
      finish({ subject: cert.subject?.CN ?? null, validTo: cert.valid_to, authorizationError: socket.authorizationError ?? null });
    });
    socket.on("error", (e) => finish({ error: String(e?.message ?? e).slice(0, 200) }));
    const timer = setTimeout(() => finish({ error: `no answer in ${timeoutMs / 1000}s` }), timeoutMs);
  });
}
