// A small IMAP server over TLS for test/mail-watch.mjs (after flowplan's
// tests/helpers/fake-mail-server.ts): one account with an INBOX in memory,
// sign-in with LOGIN, AUTHENTICATE PLAIN or XOAUTH2, EXAMINE/SELECT, IDLE,
// UID SEARCH (ALL, UID ranges, UNSEEN), UID FETCH (UID FLAGS ENVELOPE) and
// what imapflow asks on the way (CAPABILITY, ID, ENABLE, NAMESPACE, LIST,
// STATUS, NOOP). It records the commands it got (without their arguments
// after the sign-in) and never touches the network: 127.0.0.1 only.
import { createServer } from "node:tls";

const CRLF = "\r\n";
const CAPS = "IMAP4rev1 IDLE ENABLE ID AUTH=PLAIN AUTH=XOAUTH2 SASL-IR";

const quote = (value) => {
  if (value === null || value === undefined) return "NIL";
  if (/^[\x20-\x7e]*$/.test(value) && !/["\\]/.test(value)) return `"${value}"`;
  return `{${Buffer.byteLength(value)}}\r\n${value}`;
};
function addressList(value) {
  if (!value) return "NIL";
  const angle = /^(.*)<([^>]+)>$/.exec(value.trim());
  const name = angle ? angle[1].trim().replace(/^"(.*)"$/, "$1") : "";
  const [local, domain] = (angle ? angle[2] : value).trim().split("@");
  return `((${name ? quote(name) : "NIL"} NIL ${quote(local)} ${quote(domain ?? "")}))`;
}
const envelope = (m) => `(${quote(m.date)} ${quote(m.subject)} ${addressList(m.from)} ${addressList(m.from)} ${addressList(m.from)} ${addressList(m.to)} NIL NIL NIL ${quote(m.messageId)})`;

// "1:*", "3,5,7:9" → whether n is in it (max: the value of *).
function inSet(n, set, max) {
  return String(set)
    .split(",")
    .some((part) => {
      const [a, b] = part.split(":");
      const lo = a === "*" ? max : Number(a);
      const hi = b === undefined ? lo : b === "*" ? max : Number(b);
      return n >= Math.min(lo, hi) && n <= Math.max(lo, hi);
    });
}
// The words of a command line: atoms, quoted strings, parenthesised lists flattened.
function words(text) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|([^\s()]+)/g;
  let match;
  while ((match = re.exec(text))) out.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, "$1") : match[2]);
  return out;
}

export class FakeImap {
  constructor({ user, password, token = null, key, cert, uidValidity = 4242 }) {
    Object.assign(this, { user, password, token, key, cert });
    this.box = { uidValidity, uidNext: 1, messages: [] };
    this.log = [];
    this.logins = 0;
    this.sockets = new Set();
    this.idlers = new Set();
    this.authFailures = 0;
  }
  start() {
    this.server = createServer({ key: this.key, cert: this.cert, minVersion: "TLSv1.2" }, (socket) => this.session(socket));
    this.server.on("tlsClientError", () => {});
    return new Promise((resolve) => this.server.listen(0, "127.0.0.1", () => resolve((this.port = this.server.address().port))));
  }
  async close() {
    for (const s of this.sockets) s.destroy();
    await new Promise((resolve) => this.server.close(() => resolve()));
  }
  // Ends every connection (a lost network): the client must come back.
  dropAll() {
    for (const s of this.sockets) s.destroy();
  }
  deliver({ from, subject, to = "me@example.com", seen = false, body = "Secret body text" }) {
    const m = { uid: this.box.uidNext++, flags: seen ? ["\\Seen"] : [], from, subject, to, date: "Mon, 21 Dec 2026 10:00:00 +0000", messageId: `<${this.box.uidNext}@example.com>`, body };
    this.box.messages.push(m);
    for (const idler of this.idlers) idler(`* ${this.box.messages.length} EXISTS${CRLF}`);
    return m;
  }
  markSeen(uid) {
    const index = this.box.messages.findIndex((m) => m.uid === uid);
    if (index < 0) return;
    const m = this.box.messages[index];
    if (!m.flags.includes("\\Seen")) m.flags.push("\\Seen");
    for (const idler of this.idlers) idler(`* ${index + 1} FETCH (UID ${m.uid} FLAGS (${m.flags.join(" ")}))${CRLF}`);
  }
  session(socket) {
    this.sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => {
      this.sockets.delete(socket);
      this.idlers.delete(push);
    });
    const write = (text) => !socket.destroyed && socket.write(text);
    const push = (text) => write(text);
    let authed = false;
    let selected = false;
    let known = 0;
    let idleTag = null;
    let saslTag = null;
    let buffer = "";
    const authenticate = (tag, mechanism, response) => {
      const decoded = Buffer.from(response || "", "base64").toString("utf8");
      let good = false;
      if (mechanism === "PLAIN") {
        const parts = decoded.split("\u0000");
        good = parts[1] === this.user && parts[2] === this.password;
      } else if (mechanism === "XOAUTH2") good = this.token !== null && decoded === `user=${this.user}\u0001auth=Bearer ${this.token}\u0001\u0001`;
      if (good) {
        authed = true;
        this.logins++;
        write(`${tag} OK authenticated${CRLF}`);
      } else {
        this.authFailures++;
        write(`${tag} NO [AUTHENTICATIONFAILED] wrong${CRLF}`);
      }
    };
    write(`* OK [CAPABILITY ${CAPS}] fake ready${CRLF}`);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let end;
      while ((end = buffer.indexOf(CRLF)) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        // The answer to "+" of AUTHENTICATE without an initial response.
        if (saslTag) {
          const [tag, mechanism] = saslTag;
          saslTag = null;
          authenticate(tag, mechanism, line.trim());
          continue;
        }
        if (idleTag) {
          if (line.trim().toUpperCase() === "DONE") {
            write(`${idleTag} OK IDLE done${CRLF}`);
            this.idlers.delete(push);
            idleTag = null;
          }
          continue;
        }
        const space = line.indexOf(" ");
        const tag = line.slice(0, space);
        const args = words(line.slice(space + 1));
        let name = String(args.shift() || "").toUpperCase();
        let uidMode = false;
        if (name === "UID") {
          uidMode = true;
          name = String(args.shift() || "").toUpperCase();
        }
        this.log.push(uidMode ? `UID ${name}` : name);
        if (selected && known !== this.box.messages.length) {
          known = this.box.messages.length;
          write(`* ${known} EXISTS${CRLF}`);
        }
        const ok = (text = "done") => write(`${tag} OK ${text}${CRLF}`);
        const refuse = () => {
          this.authFailures++;
          write(`${tag} NO [AUTHENTICATIONFAILED] wrong${CRLF}`);
        };
        switch (name) {
          case "CAPABILITY":
            write(`* CAPABILITY ${CAPS}${CRLF}`);
            ok();
            continue;
          case "NOOP":
          case "ENABLE":
            ok();
            continue;
          case "ID":
            write(`* ID NIL${CRLF}`);
            ok();
            continue;
          case "LOGOUT":
            write(`* BYE bye${CRLF}`);
            ok();
            socket.end();
            continue;
          case "LOGIN":
            if (args[0] === this.user && args[1] === this.password) {
              authed = true;
              this.logins++;
              ok("logged in");
            } else refuse();
            continue;
          case "AUTHENTICATE": {
            const mechanism = String(args[0]).toUpperCase();
            if (args[1] === undefined) {
              saslTag = [tag, mechanism];
              write(`+ ${CRLF}`);
            } else authenticate(tag, mechanism, String(args[1]));
            continue;
          }
        }
        if (!authed) {
          write(`${tag} BAD sign in first${CRLF}`);
          continue;
        }
        const box = this.box;
        const max = Math.max(0, ...box.messages.map((m) => m.uid));
        const seqOf = (m) => box.messages.indexOf(m) + 1;
        switch (name) {
          case "NAMESPACE":
            write(`* NAMESPACE (("" "/")) NIL NIL${CRLF}`);
            ok();
            continue;
          case "LIST":
          case "LSUB":
            write(`* ${name} (\\HasNoChildren) "/" INBOX${CRLF}`);
            ok();
            continue;
          case "STATUS": {
            const unseen = box.messages.filter((m) => !m.flags.includes("\\Seen")).length;
            write(`* STATUS INBOX (MESSAGES ${box.messages.length} UNSEEN ${unseen} UIDNEXT ${box.uidNext} UIDVALIDITY ${box.uidValidity})${CRLF}`);
            ok();
            continue;
          }
          case "SELECT":
          case "EXAMINE":
            selected = true;
            known = box.messages.length;
            write(`* ${known} EXISTS${CRLF}* 0 RECENT${CRLF}* OK [UIDVALIDITY ${box.uidValidity}] ok${CRLF}* OK [UIDNEXT ${box.uidNext}] ok${CRLF}`);
            write(`* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)${CRLF}`);
            ok(`[${name === "SELECT" ? "READ-WRITE" : "READ-ONLY"}] selected`);
            this.log.push(`(${name} INBOX)`);
            continue;
          case "IDLE":
            write(`+ idling${CRLF}`);
            idleTag = tag;
            this.idlers.add(push);
            continue;
          case "SEARCH": {
            let hits = [...box.messages];
            for (let i = 0; i < args.length; i++) {
              const key = String(args[i]).toUpperCase();
              if (key === "UNSEEN") hits = hits.filter((m) => !m.flags.includes("\\Seen"));
              else if (key === "SEEN") hits = hits.filter((m) => m.flags.includes("\\Seen"));
              else if (key === "UID") {
                const set = args[++i];
                hits = hits.filter((m) => inSet(m.uid, set, max));
              }
            }
            write(`* SEARCH${hits.map((m) => ` ${uidMode ? m.uid : seqOf(m)}`).join("")}${CRLF}`);
            ok();
            continue;
          }
          case "FETCH": {
            const items = args.slice(1).map((s) => s.toUpperCase());
            // Only what a notification needs is ever asked: a body is a failure.
            if (items.some((i) => i.startsWith("BODY") || i.startsWith("RFC822"))) this.log.push("(BODY ASKED)");
            for (const m of box.messages.filter((m) => (uidMode ? inSet(m.uid, args[0], max) : inSet(seqOf(m), args[0], box.messages.length)))) {
              const parts = [`UID ${m.uid}`];
              if (items.includes("FLAGS")) parts.push(`FLAGS (${m.flags.join(" ")})`);
              if (items.includes("ENVELOPE")) parts.push(`ENVELOPE ${envelope(m)}`);
              write(`* ${seqOf(m)} FETCH (${parts.join(" ")})${CRLF}`);
            }
            ok();
            continue;
          }
          default:
            write(`${tag} BAD unknown${CRLF}`);
        }
      }
    });
  }
}
