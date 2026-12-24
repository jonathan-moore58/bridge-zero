// One private hosted check. The deployment injects its own settings server-side.
// Neither the website nor the API accepts a custom upstream, recipient or order ID.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { verifyMessage, type Address, type Hex } from "viem";
import { canonical, checkTicket, origin, unpaidMode, type Outcome, type Ticket } from "../../src/app/ibridge/unpaid.ts";
import { endpoint } from "../../src/app/ibridge/deployment.ts";
import { validatePlan } from "../../src/app/plan.ts";
import { bridgeRead } from "./config.ts";
import { runUnpaid } from "./unpaid-run.ts";
import { keys } from "./http.ts";
import { object, Problem, requireThat, type Transport } from "./v2.ts";

type Settings = {
  inviteHash: string; accountHash: string; recipient: string;
  secret: string; reservation: string; closeAt: number;
};
type Cache = {
  get(key: string): Promise<unknown>;
  set(key: string, value: Outcome, options: { ttl: number; name: string }): Promise<void>;
};
type Runtime = {
  cache: Cache; waitUntil(work: Promise<unknown>): void;
  config?: typeof bridgeRead; transport?: Transport;
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
function match(value: string, expected: string) {
  return timingSafeEqual(Buffer.from(digest(value)), Buffer.from(expected));
}
function nonceFor(s: Settings, timestamp: number, revision: number, client: string) {
  // Bind a fresh login to this single configured account, amount and destination.
  const b = createHmac("sha256", s.secret)
    .update(JSON.stringify([s.reservation, s.accountHash, s.recipient, "BSC", "1", timestamp, revision, client])).digest();
  b[6] = (b[6]! & 15) | 64;
  b[8] = (b[8]! & 63) | 128;
  const h = b.toString("hex");
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join("-");
}

export function makeHosted(s: Settings, runtime: Runtime) {
  const slot = "unpaid-" + digest(s.reservation);
  let current: Outcome | undefined;
  async function store(result: Outcome) {
    // Only sanitized outcome fields. No wallet address, signature, token or raw response.
    await runtime.cache.set(slot, { ...result }, {ttl:3600, name:""}).catch(() => {});
  }
  async function process(data: Record<string, unknown>, client: string) {
    requireThat(typeof data.invite === "string" && /^[\da-f]{32}$/.test(data.invite) &&
      match(data.invite, s.inviteHash), 403, "Open your private test link.");
    requireThat(["prepare","start","status"].includes(String(data.action)), 404, "Unknown action.");
    const prior = current ?? await runtime.cache.get(slot) as Outcome | null;
    if (data.action === "status" || prior) return { progress: prior ?? null };
    requireThat(Date.now() < s.closeAt, 410, "Test window closed.");
    requireThat(typeof data.address === "string" && /^0x[\da-f]{40}$/i.test(data.address) &&
      match(data.address.toLowerCase(),s.accountHash), 403, "Select the BSC wallet that received the WPOT.");
    const input = canonical({chain:"BSC", amount:"1", address:data.address, recipient:s.recipient});
    if (data.action === "prepare") {
      keys(data,"invite","action","address");
      const bridge = await (runtime.config ?? bridgeRead)();
      validatePlan({ out:false, amount:"1", recipient:input.recipient }, { bridge, pool:null, at:Date.now() });
      const timestamp = Math.floor(Date.now()/1000);
      const revision = bridge.revision;
      const ticket: Ticket = {...input, origin:client, timestamp, nonce:nonceFor(s, timestamp, revision, client)};
      return current ? {progress:current} : { ticket, revision };
    }
    keys(data,"invite","action","address","timestamp","revision","nonce","signature");
    const {timestamp, revision, nonce, signature} = data;
    requireThat(typeof timestamp==="number" && Number.isSafeInteger(timestamp) &&
      typeof revision==="number" && Number.isSafeInteger(revision) &&
      nonce === nonceFor(s, timestamp, revision, client) && typeof signature==="string" &&
      /^0x[\da-f]{130}$/i.test(signature), 400, "Review a fresh login.");
    const ticket: Ticket = {...input, origin:client, timestamp, nonce};
    const message = checkTicket(ticket, input, client);
    requireThat(await verifyMessage({address:input.address as Address, message, signature:signature as Hex})
      .catch(()=>false), 403, "Invalid login signature.");
    if (current) return {progress:current};
    // Consume synchronously. A second instance gets the same provider idempotency key.
    const progress: Outcome = {phase:"login"};
    current = progress;
    const task = (async () => {
      const startedAt = Date.now();
      const transport: Transport = (req) => {
        // Leave time for cancellation and confirmation within the 60 second function.
        const ms = req.method === "POST" && !req.url.endsWith("/cancel") ? 6500 : 2700;
        const remaining = 52500 - (Date.now()-startedAt);
        if (remaining < 200 || (req.url.endsWith("/requests") && remaining < 22000))
          throw Error("Deadline reached");
        return (runtime.transport ?? fetch)(new Request(req, {
          signal:AbortSignal.any([req.signal,AbortSignal.timeout(Math.min(ms, remaining))]),
        }));
      };
      try {
        await store(progress);
        await runUnpaid(ticket, signature, progress, revision, transport, s.reservation);
      } catch {
        progress.phase="attention";
        progress.reason="ORDER_UNKNOWN";
      } finally {
        await store(progress);
      }
    })();
    runtime.waitUntil(task);
    await task;
    return {progress};
  }
  return async function handler(req: {
    method:string; headers: Record<string, string>; body: unknown;
  }, res: {setHeader(name:string,value:string):void;status(n:number):any}) {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Vary","Origin");
    res.setHeader("X-Content-Type-Options","nosniff");
    const client = req.headers.origin;
    if (client !== origin && client !== endpoint) return res.status(403).end();
    res.setHeader("Access-Control-Allow-Origin",client);
    if (req.method==="OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods","POST");
      res.setHeader("Access-Control-Allow-Headers","Content-Type");
      return res.status(204).end();
    }
    try {
      requireThat(req.method==="POST",405,"Use POST.");
      const type = req.headers["content-type"]?.split(";")[0];
      requireThat(type==="application/json" || type==="text/plain",415,"Use JSON.");
      requireThat(Number(req.headers["content-length"]??0)<=2048,400,"Invalid request.");
      // A text/plain POST avoids an OPTIONS request on mobile. Enforce the same
      // origin allowlist, JSON schema, wallet restrictions and signature checks.
      let body = req.body;
      if (type==="text/plain") {
        if (Buffer.isBuffer(body)) body=body.toString("utf8");
        requireThat(typeof body==="string" && Buffer.byteLength(body)<=2048,400,"Invalid request.");
        try { body=JSON.parse(body); } catch { throw new Problem(400,"Invalid JSON."); }
      }
      requireThat(object(body) && Buffer.byteLength(JSON.stringify(body))<=2048,400,"Invalid request.");
      const result = await process(body,client);
      return res.status(200).json({mode:unpaidMode,...result});
    } catch (error) {
      return res.status(error instanceof Problem ? error.status : 502).json({
        mode:unpaidMode,error:error instanceof Problem ? error.message : "Check the route, login expiry and order status.",
      });
    }
  };
}
