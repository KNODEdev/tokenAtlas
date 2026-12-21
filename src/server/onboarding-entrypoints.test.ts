import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("real server gates automatic and manual collection before consent and after pause", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-onboarding-api-"));
  const database = path.join(root, "atlas.sqlite");
  const script = path.join(root, "entrypoints.ts");
  for (const name of ["config", "archive", "home", "home/.claude", "home/.codex/sessions"]) fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.writeFileSync(path.join(root, "config/accounts.json"), JSON.stringify({version:2,subscriptions:[],sources:[]}));
  fs.writeFileSync(path.join(root, "home/.claude/.credentials.json"), "synthetic credential sentinel");
  fs.writeFileSync(path.join(root, "home/.codex/sessions/history.jsonl"), "synthetic source sentinel");
  fs.writeFileSync(path.join(root, "home/auth.json"), "synthetic credential sentinel");
  fs.writeFileSync(script, `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import {startServer} from ${JSON.stringify(path.join(import.meta.dir, "server-lifecycle.ts"))};
    const originalRead = fs.readFileSync;
    let sourceReads = 0, network = 0, providerRuns = 0;
    fs.readFileSync = function(file,...args) {
      if (/credentials|auth\\.json|history\\.jsonl/.test(String(file))) sourceReads++;
      return originalRead.call(this,file,...args);
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input,options) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.startsWith("http://127.0.0.1:")) { network++; throw new Error("unexpected network"); }
      return originalFetch(input,options);
    };
    const timers=[];
    const running = startServer(0, ${JSON.stringify(database)}, {gaugeJournalRoot:null,
      codexProbeRunner:async()=>{providerRuns++;return {ts:new Date().toISOString(),probed:0,rows:0,errors:[]};},
      setTimeout:fn=>{timers.push(fn);return {unref(){}};},setInterval:fn=>{timers.push(fn);return {unref(){}};},clearTimeout:()=>{},clearInterval:()=>{}});
    const changed=running.ctx.onboardingChanged;
    let starts=0;running.ctx.onboardingChanged=()=>{starts++;changed?.();};
    const base="http://127.0.0.1:"+running.server.port;
    const get=async url=>{const response=await fetch(base+url);return {status:response.status,body:await response.json()};};
    const post=async(url,body)=>{const response=await fetch(base+url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
    try {
      assert.equal((await get("/api/onboarding")).body.required,true);
      assert.equal((await get("/api/setup/preview")).status,200);
      const setup=await get("/api/setup");assert.equal(setup.status,200);assert.deepEqual(setup.body.profiles,[]);
      for(const timer of timers) await timer();
      for(const route of ["/api/sync","/api/account-state","/api/analysis/rebuild","/api/setup/cloud-sessions","/api/claude-login","/api/projects/remap","/api/setup/archive-move"])
        assert.equal((await post(route,{})).status,403,route);
      assert.equal((await post("/api/onboarding",{access:{localHistory:true}})).status,400);
      assert.equal((await get("/api/onboarding")).body.required,true);
      assert.equal((await post("/api/onboarding/preferences",{experience:"full"})).status,200);
      assert.equal(starts,0);
      assert.equal((await get("/api/onboarding")).body.required,true);
      assert.equal((await post("/api/onboarding",{access:{localHistory:false,accountLimits:false,cloudHistory:false,prices:false}})).status,200);
      assert.equal((await post("/api/setup/confirm",{})).status,200);
      for(const route of ["/api/sync","/api/account-state","/api/setup/cloud-sessions","/api/claude-login","/api/projects/remap"])
        assert.equal((await post(route,{})).status,403,route);
      assert.equal((await post("/api/onboarding/background",{paused:true})).body.background.paused,true);
      for(const timer of timers) await timer();
      assert.equal((await post("/api/sync",{})).status,403);
      assert.equal((await get("/api/onboarding")).body.background.pausing,false);
      assert.deepEqual({sourceReads,network,providerRuns},{sourceReads:0,network:0,providerRuns:0});
      assert.equal((await post("/api/onboarding/background",{paused:false})).body.background.paused,false);
      console.log("ONBOARDING_GATE_OK");
    } finally { running.close(); }
    process.exit(0);
  `);
  try {
    const child = Bun.spawn([process.execPath, script], {env:{...process.env,TOKENATLAS_CONFIG:path.join(root,"config"),TOKENATLAS_ARCHIVE:path.join(root,"archive"),
      TOKENATLAS_LOCAL_STATE:path.join(root,"state"),TOKENATLAS_GLM_AUTH:path.join(root,"home/auth.json"),USERPROFILE:path.join(root,"home"),HOME:path.join(root,"home"),
      TOKENATLAS_SYNC_MINUTES:"5",TOKENATLAS_PROBE_MINUTES:"1",TOKENATLAS_GEMINI_MINUTES:"1"},stdout:"pipe",stderr:"pipe"});
    const [code,stdout,stderr] = await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
    if(code!==0) throw new Error(stderr+stdout);
    expect(stdout).toContain("ONBOARDING_GATE_OK");
  } finally { fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:50}); }
}, 60_000);
