// One local user's test. Never serve the reservation API on a public interface.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { origin, phone, canonical, checkTicket, terminal, unpaidMode, type Outcome, type Ticket } from "../../src/app/ibridge/unpaid.ts";
import { validatePlan } from "../../src/app/plan.ts";
import { bridgeRead } from "./config.ts";
import { runUnpaid } from "./unpaid-run.ts";
import { keys, read } from "./http.ts";
import { Problem, requireThat } from "./v2.ts";

const { host, port, hostname } = new URL(phone);
const pairing = randomBytes(9).toString("base64url");
const expires = Date.now() + 20 * 60_000;
let failures = 0;
let pending: { ticket: Ticket; revision: number } | undefined;
let progress: Outcome | undefined;

async function handle(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, data: object) => {
    if (!res.destroyed) res.writeHead(status, { "Content-Type": "application/json" })
      .end(JSON.stringify({ mode: unpaidMode, ...data }));
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    requireThat(req.socket.remoteAddress === hostname && req.headers.host === host &&
      req.headers.origin === origin, 403, "Use the Bridge Zero GitHub page on this device.");
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    requireThat(["/status", "/prepare", "/start"].includes(req.url ?? ""), 404, "Unknown action.");
    if (req.method === "OPTIONS") {
      requireThat(req.headers["access-control-request-method"] === "POST", 405, "POST only.");
      res.writeHead(204, {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type, X-Bridge-Pair",
        "Access-Control-Allow-Private-Network": "true",
      }).end();
      return;
    }
    requireThat(req.method === "POST", 405, "POST only.");
    const key = req.headers["x-bridge-pair"];
    requireThat(failures < 10, 403, "Pairing locked. Check the phone terminal.");
    if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{12}$/.test(key) ||
        !timingSafeEqual(Buffer.from(key), Buffer.from(pairing))) {
      failures++;
      throw new Problem(403, "Check the pairing code on your phone.");
    }
    const data = await read(req);
    if (req.url === "/status") {
      keys(data);
      return send(200, { progress: progress ?? null });
    }
    requireThat(!progress && Date.now() < expires, 409, "Session used or expired. Check status first.");
    if (req.url === "/prepare") {
      keys(data, "chain", "address", "amount", "recipient");
      let input;
      try { input = canonical(data as Ticket); }
      catch { throw new Problem(400, "Check the two wallet addresses and the 1 WPOT amount."); }
      const bridge = await bridgeRead();
      validatePlan({ out: false, amount: input.amount, recipient: input.recipient }, { bridge, pool: null, at: Date.now() });
      requireThat(!progress, 409, "Already started.");
      const ticket = { ...input, origin, timestamp: Math.floor(Date.now() / 1000), nonce: randomUUID() };
      pending = { ticket, revision: bridge.revision };
      return send(200, { ticket });
    }
    keys(data, "nonce", "signature");
    requireThat(pending && pending.ticket.nonce === data.nonce, 409, "Review the test again.");
    const { ticket, revision } = pending;
    checkTicket(ticket, ticket, origin);
    requireThat(typeof data.signature === "string" && /^0x[\da-fA-F]{130}$/.test(data.signature),
      400, "Expected a wallet login signature.");
    // Consume before the first await. Closing the browser does not stop cleanup.
    pending = undefined;
    const state: Outcome = { phase: "login" };
    progress = state;
    void runUnpaid(ticket, data.signature, state, revision)
      .catch(() => { state.phase = "attention"; state.reason = "ORDER_UNKNOWN"; })
      .finally(() => {
        console.log("Result", state.phase, state.after ?? state.reason ?? "");
        if (state.phase === "attention") console.log("Check official iBridge history. Do not pay or retry.");
      });
    return send(202, { progress: state });
  } catch (e) {
    return e instanceof Problem ? send(e.status, { error: e.message }) :
      send(502, { error: "Unable to validate the route or login. No further action was taken." });
  }
}

const server = createServer({ requestTimeout: 12_000, headersTimeout: 8_000 }, handle);
server.on("error", () => {
  console.error("Could not start the local helper. Do not pair or sign.");
  process.exitCode = 1;
});
server.listen(Number(port), hostname, () => {
  console.log("Bridge Zero • 1 WPOT to POT • unpaid only");
  console.log("Pairing code:", pairing);
  console.log("Enter only on " + origin + "/bridge-zero/mainnet/unpaid/");
  console.log("Keep this running through cancellation. Never approve or pay. Stop with Ctrl+C after the result.");
});
setInterval(() => {
  if (Date.now() > expires + 15 * 60_000 && (!progress || terminal(progress))) server.close();
}, 30_000).unref();
