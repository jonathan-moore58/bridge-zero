import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { makeHosted } from "../build/ibridge/hosted.ts";
import { loginPath, orderPath, quotePath, type Transport } from "../build/ibridge/v2.ts";
import { loginMessage, origin, type Outcome } from "../src/app/ibridge/unpaid.ts";
import { endpoint } from "../src/app/ibridge/deployment.ts";
import { SENDER } from "../src/app/inspection/checks.ts";

const hash = (x: string) => createHash("sha256").update(x).digest("hex");
function setup() {
  const wallet = privateKeyToAccount(generatePrivateKey());
  const invite = randomUUID().replaceAll("-", "");
  const settings = {
    accountHash:hash(wallet.address.toLowerCase()), inviteHash:hash(invite),
    reservation: randomUUID(), recipient:"5CMcQCiNUD6HeYXcSQuCYLebTaFqryFyg8ERL59JupCYwcx8",
    secret:randomUUID(), closeAt:Date.now()+120000,
  };
  const records = new Map<string,Outcome>();
  const cache = {
    get: async (k:string) => records.get(k),
    set: async (k:string, v:Outcome) => {records.set(k, structuredClone(v));},
  };
  const calls:string[] = [];
  const id = randomUUID();
  let closed = false;
  const transport: Transport = async req => {
    const {pathname:path} = new URL(req.url);
    calls.push(req.method+" "+path);
    const body = req.method==="POST" ? await req.json() : {};
    if (path===loginPath) return Response.json({chain:"BSC",address:wallet.address,access_token:"fixture"});
    if (path===quotePath) return Response.json({
      quote_id:"q",chain_id:56,sender_contract:SENDER,amount:"1",revision:51,currency:"POT",
      expires_at:new Date(Date.now()+50000).toISOString(),plan_version:"bnb-sender-v1",
    });
    if (path===orderPath) assert.equal(body.idempotency_key,settings.reservation);
    if (path.endsWith("/cancel")) closed=true;
    return Response.json({id,currency:"POT",amount:"1",idempotency_key:settings.reservation,
      source_chain:"BSC",source_address:wallet.address,target_address:settings.recipient,
      status:closed?"CANCELLED":"AWAITING_PAYMENT", funds_status:"NOT_RECEIVED"});
  };
  const runtime = {transport,cache,waitUntil:()=>{},config:async()=>({
    revision:51,fee:"0.5",inbound:true,outbound:true,minimum:null,maxWpot:"500",maxPot:"100",
  })};
  const server = makeHosted(settings,runtime);
  async function send(action:string,data:object={},from=origin,handler=server) {
    let code=0;
    const res={setHeader(){},status(n:number){code=n;return this;},json:(obj:object)=>obj,end:()=>null};
    const body=await handler({method:"POST",headers:{origin:from,"content-type":"application/json"},
      body:{action,invite,...data}},res);
    return {code,body};
  }
  return {wallet,settings,send,records,calls,runtime,invite,server};
}

test("mobile text requests accept exactly two origins and bind each login to its page", async () => {
  const {server, invite, wallet, calls, send}=setup();
  async function mobile(from:string, body:string, type="text/plain;charset=UTF-8") {
    let code=0;
    const res={setHeader(){},status(n:number){code=n;return this;},json:(obj:object)=>obj,end:()=>null};
    const data=await server({method:"POST",headers:{origin:from,"content-type":type},body},res);
    return {code,data};
  }
  const address=wallet.address;
  const request=JSON.stringify({action:"prepare",invite,address});
  for (const from of ["null", "", endpoint+".example.org", "https://example.org"])
    assert.equal((await mobile(from,request)).code,403);
  assert.equal((await mobile(endpoint,"{")).code,400);
  assert.equal((await mobile(endpoint," ".repeat(2100)+request)).code,400);
  assert.equal((await mobile(endpoint,request,"application/x-www-form-urlencoded")).code,415);
  assert.equal((await mobile(origin,request)).data.ticket.origin,origin);
  const {ticket,revision}=(await mobile(endpoint,request)).data;
  assert.equal(ticket.origin,endpoint);
  const signature=await wallet.signMessage({message:loginMessage(ticket)});
  const data={address,nonce:ticket.nonce,timestamp:ticket.timestamp,revision,signature};
  assert.equal((await send("start",data,origin)).code,400);
  assert.deepEqual(calls,[]);
  const run=await mobile(endpoint,JSON.stringify({action:"start",invite,...data}));
  assert.equal(run.data.progress.after,"CANCELLED");
  const prior=await send("status",{},origin);
  assert.equal(prior.body.progress.id,run.data.progress.id);
  assert.equal(calls.filter(v=>v==="POST "+orderPath).length,1);
});

test("Only the invited wallet, origin and fixed action can prepare a reservation",async()=>{
  const {send,wallet,calls,settings}=setup();
  const input={address:wallet.address};
  assert.equal((await send("prepare",input,"https://example.org")).code,403);
  assert.equal((await send("prepare",{...input,invite:"0000"})).code,403);
  assert.equal((await send("prepare",{address:"0x"+"1".repeat(40)})).code,403);
  assert.equal((await send("prepare",{...input,amount:"5"})).code,400);
  assert.equal((await send("prepare",{...input,recipient:"other"})).code,400);
  assert.equal((await send("payment",input)).code,404);
  const {body}=await send("prepare",input);
  const {timestamp,nonce}=body.ticket;
  const fake={...input,timestamp,nonce,revision:51,signature:"0x"+"1".repeat(130)};
  assert.equal((await send("start",{...fake,timestamp:timestamp+1})).code,400);
  assert.equal((await send("start",fake)).code,403);
  settings.closeAt=0;
  assert.equal((await send("prepare",input)).code,410);
  assert.deepEqual(calls,[]);
});

test("One wallet login triggers one reservation, automatic cancellation and a fresh confirmation read",async()=>{
  const {send,wallet,calls,records,settings,runtime}=setup();
  const {body}=await send("prepare",{address:wallet.address});
  const {timestamp,nonce}=body.ticket;
  const signature=await wallet.signMessage({message:loginMessage(body.ticket)});
  const start={address:wallet.address,timestamp,nonce,signature,revision:51};
  await Promise.all([send("start",start),send("start",start)]);
  const again=await send("start",start,origin,makeHosted(settings,runtime));
  assert.equal(again.body.progress.phase,"cancelled");
  assert.equal(again.body.progress.after,"CANCELLED");
  assert.equal(calls.length,6);
  assert.equal(calls.filter(v=>v==="POST "+orderPath).length,1);
  assert.ok(calls[4]?.endsWith("/cancel"));
  assert.ok(calls[5]?.startsWith("GET "+orderPath));
  const persisted=JSON.stringify([...records]);
  for(const secret of [wallet.address,settings.recipient,signature,nonce,settings.secret,"fixture"])
    assert.equal(persisted.includes(secret),false);
});
