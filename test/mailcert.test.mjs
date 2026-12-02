import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { test } from "node:test";
import { composeEmail } from "../src/notify.mjs";
import { parseMailHosts, readCert } from "../src/mailcert.mjs";
import { MAIL_CERT_WARN_DAYS, judgeMailCert } from "../src/rules.mjs";

// The real certificate mail.businessgrowth-alliance.com presented on 2026-12-02 (openssl, 13:46Z).
const bga = {
  host: "mail.businessgrowth-alliance.com",
  port: 993,
  subject: "*.businessgrowth-alliance.com",
  validTo: "Dec  1 18:53:14 2026 GMT",
};

test("2026-12-02: BGA's expired mail certificate is reported, with the port and the date", () => {
  const problem = judgeMailCert(bga, new Date("2026-12-02T13:46:00Z"));
  assert.match(problem, /^mail server mail\.businessgrowth-alliance\.com:993: /);
  assert.match(problem, /EXPIRED at 2026-12-01T18:53:14Z/);
});

test("it warns 14 days ahead, not 15", () => {
  assert.equal(MAIL_CERT_WARN_DAYS, 14);
  assert.match(judgeMailCert(bga, new Date("2026-11-17T18:53:15Z")), /expires in 13 day\(s\)/);
  assert.match(judgeMailCert(bga, new Date("2026-11-17T18:53:14Z")), /expires in 14 day\(s\)/);
  assert.equal(judgeMailCert(bga, new Date("2026-11-16T18:53:13Z")), null);
});

test("a healthy certificate (MWS, valid to 2027-01-26) says nothing", () => {
  const mws = { host: "mail.marketwellsolutions.com", port: 465, validTo: "Jan 26 02:28:56 2027 GMT" };
  assert.equal(judgeMailCert(mws, new Date("2026-12-02T13:46:00Z")), null);
});

test("a server that cannot be reached, or a date that cannot be read, is a problem", () => {
  assert.match(judgeMailCert({ host: "mail.x.test", port: 993, error: "ECONNREFUSED" }, new Date()), /could not read/);
  assert.match(judgeMailCert({ host: "mail.x.test", port: 993, validTo: "soon" }, new Date()), /no readable expiry/);
});

test("parseMailHosts reads host:port pairs and defaults the port to 993", () => {
  assert.deepEqual(parseMailHosts(" mail.a.test:465, mail.b.test ,"), [
    { host: "mail.a.test", port: 465 },
    { host: "mail.b.test", port: 993 },
  ]);
  assert.deepEqual(parseMailHosts(""), []);
});

test("a mail-only problem is not mailed as the website being DOWN", () => {
  const base = { site: "https://businessgrowth-alliance.com", checkedAt: "2026-12-02T13:46:00Z", change: "down", pages: [] };
  const mailOnly = composeEmail({ ...base, problems: [judgeMailCert(bga, new Date("2026-12-02T13:46:00Z"))] });
  assert.match(mailOnly.subject, /^MAIL CERTIFICATE: businessgrowth-alliance\.com/);
  assert.match(mailOnly.text, /EXPIRED/);
  const both = composeEmail({ ...base, problems: ["https://x.test/: HTTP 503", mailOnly.text.split("\n- ")[1]] });
  assert.equal(both.subject, "DOWN: businessgrowth-alliance.com");
});

test("readCert reads a certificate it does not trust, with its expiry date, over real TLS", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mailcert-"));
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3", "-subj", "/CN=mail.test.local",
    "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"),
  ], { stdio: "ignore" });
  const cert = readFileSync(join(dir, "cert.pem"));
  const notAfter = execFileSync("openssl", ["x509", "-noout", "-enddate", "-in", join(dir, "cert.pem")]).toString().trim().replace("notAfter=", "");
  const server = tls.createServer({ key: readFileSync(join(dir, "key.pem")), cert }, (s) => s.end());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const seen = await readCert({ host: "127.0.0.1", port: server.address().port }, 5_000);
    assert.equal(seen.error, undefined);
    assert.equal(seen.subject, "mail.test.local");
    assert.equal(Date.parse(seen.validTo), Date.parse(notAfter));
    // Three days left: inside the warning window.
    assert.match(judgeMailCert(seen, new Date()), /expires in 2 day\(s\)/);
  } finally {
    server.close();
  }
});

test("readCert reports a closed port as an error instead of hanging", async () => {
  const server = tls.createServer({});
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  await new Promise((r) => server.close(r));
  const seen = await readCert({ host: "127.0.0.1", port }, 3_000);
  assert.ok(seen.error);
});
