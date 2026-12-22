import test from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { randomUUID } from "node:crypto";
import { canonical, origin, loginMessage, checkTicket, type Outcome, type Ticket } from "../src/app/ibridge/unpaid.ts";
import { SENDER } from "../src/app/inspection/checks.ts";
import { loginPath, orderPath, quotePath, type Transport } from "../build/ibridge/v2.ts";
import { runUnpaid } from "../build/ibridge/unpaid-run.ts";

const signer = privateKeyToAccount(generatePrivateKey());
function prepare(): Ticket {
  return { chain: "BSC", amount: "1", address: signer.address,
    recipient: "5CMcQCiNUD6HeYXcSQuCYLebTaFqryFyg8ERL59JupCYwcx8",
    origin, timestamp: Math.floor(Date.now()/1000), nonce: randomUUID() };
}

test("Only a fresh 1 WPOT challenge with the original V3 recipient is eligible", () => {
  const t = prepare();
  const input = canonical(t);
  assert.equal(checkTicket(t, input, origin), loginMessage(t));
  for (const item of [{amount:"5"}, {amount:"1.01"}, {chain:"PORTALDOT"}, {recipient:signer.address}])
    assert.throws(() => canonical({ ...t,...item } as Ticket));
  assert.throws(() => checkTicket(t,input,"https://unrelated.invalid"));
  assert.throws(() => checkTicket(t,input,origin, (t.timestamp + 120)*1000));
  assert.throws(() => checkTicket(t,{ ...input, recipient:"changed" },origin));
});

for (const scenario of ["success", "wrong wallet", "wrong order", "payment", "unconfirmed", "no route", "bad signature"]) {
  test("Unpaid order · " + scenario, async () => {
    const t = prepare(), progress: Outcome = { phase: "login" };
    let order: Record<string,unknown> = {};
    const paths: string[] = [];
    const id = randomUUID();
    const send: Transport = async (r) => {
      const u = new URL(r.url);
      assert.equal(u.origin, "https://bridge-api.portaldot.dev");
      const path = u.pathname;
      paths.push(r.method + " " + path);
      const body = r.method === "POST" ? await r.json() : {};
      if (path === loginPath) return Response.json({access_token:"fixture-only",chain:t.chain,
        address: scenario === "wrong wallet" ? "other" : t.address});
      if (path === quotePath) return Response.json({quote_id:"quote",chain_id:56,amount:"1",currency:"POT",
        revision:51,plan_version:"bnb-sender-v1",sender_contract:SENDER,expires_at:new Date(Date.now()+60000).toISOString()});
      if (path === orderPath) {
        if (scenario === "no route") return Response.json({code:"NO_ROUTE"},{status:400});
        order = {...body,id,source_address:t.address,source_chain:"BSC",status:"AWAITING_PAYMENT",funds_status:"NOT_RECEIVED"};
        return Response.json(order);
      }
      if (path === orderPath + "/" + id) {
        if (scenario === "payment") return Response.json({...order,source_tx_hash:"present"});
        if (scenario === "wrong order") return Response.json({...order,id:"other"});
        return Response.json(order);
      }
      if (path === orderPath + "/" + id + "/cancel") {
        order.status = scenario === "unconfirmed" ? "PENDING" : "CANCELLED";
        return Response.json({status:"CANCELLED"});
      }
      if (path === "/api/bridge/v2/transactions") return Response.json({items:[]});
      throw Error("Unexpected request");
    };
    const signature = await signer.signMessage({message: scenario === "bad signature" ? "other" : loginMessage(t)});
    await runUnpaid(t,signature,progress,51,send);
    assert.equal(paths.filter(p=>p==="POST "+orderPath).length, ["bad signature","wrong wallet"].includes(scenario) ? 0 : 1);
    assert.equal(paths.filter(p=>p.endsWith("/cancel")).length, ["success","unconfirmed"].includes(scenario)?1:0);
    assert.equal(paths.some(p=>p.includes("/payment")),false);
    if (scenario==="success") {
      assert.equal(progress.phase,"cancelled");
      assert.equal(progress.after,"CANCELLED");
      assert.equal(paths.at(-1),"GET "+orderPath+"/"+id);
    } else if (scenario==="no route") {
      assert.equal(progress.reason,"NO_ROUTE");
      assert.equal(progress.history,"empty");
    } else if (scenario==="bad signature") {
      assert.equal(paths.length,0);
      assert.equal(progress.reason,"INVALID_SIGNATURE");
    } else if (scenario==="wrong wallet") assert.equal(progress.reason,"LOGIN_FAILED");
    else assert.equal(progress.phase,"attention");
  });
}
