import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function scenario(mode: "local" | "cloud") {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"atlas-onboarding-yes-"));
  const home=path.join(root,"home"),archive=path.join(root,"archive"),config=path.join(root,"config"),database=path.join(root,"atlas.sqlite");
  for(const folder of [home,archive,config,path.join(home,".claude")])fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(config,"accounts.json"),JSON.stringify({version:2,subscriptions:[],sources:[]}));
  fs.writeFileSync(path.join(home,".claude/.credentials.json"),"synthetic credential sentinel");
  const module=(relative:string)=>JSON.stringify(path.join(import.meta.dir,relative));
  const script=path.join(root,"affirmative.ts");
  fs.writeFileSync(script,`
    import assert from "node:assert/strict";import fs from "node:fs";import path from "node:path";
    import {startServer} from ${module("server-lifecycle.ts")};
    import {saveSetup} from ${module("setup.ts")};
    import {SyncCoordinator} from ${module("../sync/coordinator.ts")};
    import {readOnboarding,saveOnboarding} from ${module("../config/onboarding.ts")};
    import {cloudProfiles} from ${module("../sync/claude-cloud-sync.ts")};
    import {ensureArchiveIdentity} from ${module("../sync/archive-inventory.ts")};
    const database=process.env.TOKENATLAS_DB!,home=process.env.USERPROFILE!,archive=process.env.TOKENATLAS_ARCHIVE!;
    const mode=${JSON.stringify(mode)};let runnerCalls=0,blockedReads=0;
    const running=startServer(0,database,{gaugeJournalRoot:null,setTimeout:()=>({unref(){}}),setInterval:()=>({unref(){}}),clearTimeout:()=>{},clearInterval:()=>{}});
    const base="http://127.0.0.1:"+running.server.port;
    const post=async(route,body)=>{const res=await fetch(base+route,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const data=await res.json();assert.equal(res.status,200,route+JSON.stringify(data));return data;};
    const setup=await(await fetch(base+"/api/setup")).json();
    assert.equal(setup.profiles.length,0);
    const suggestions=setup.suggestion.filter(row=>row.vendor==="claude");
    assert.equal(suggestions.length,1,"Claude-only folder must be suggested before reading its credentials");
    const sources=suggestions.map(({vendor,machine,login,home,source_home})=>({vendor,machine,login,home,source_home}));
    saveSetup({sources,subscriptions:[]},{envFile:path.join(${JSON.stringify(root)},".env"),sqlite:running.ctx.sqlite,dbPath:database});
    let coordinator;
    if(mode==="local") {
      running.ctx.syncRunner=async(_root,dbPath,request)=>{
        runnerCalls++;ensureArchiveIdentity(archive);assert.equal(request.mode,"incremental");
        coordinator=new SyncCoordinator({dbPath,rootDir:process.cwd(),prepareStage:()=>{},refreshDerived:()=>{}});
        try{return await coordinator.enter(request).completion;}finally{coordinator.close();}
      };
      const source=path.join(home,".claude/projects/fixture/session.jsonl");fs.mkdirSync(path.dirname(source),{recursive:true});
      fs.writeFileSync(source,JSON.stringify({type:"assistant",timestamp:"2026-10-30T12:00:00Z",sessionId:"fixture",message:{id:"local-accepted",model:"claude-sonnet",usage:{input_tokens:11,output_tokens:3}}})+"\\n");
    }
    await post("/api/onboarding",{access:{localHistory:mode==="local",accountLimits:false,cloudHistory:mode==="cloud",prices:false}});
    if(mode==="cloud") {
      const selected=cloudProfiles(database);assert.equal(selected.length,1);
      const cloud=selected[0].archiveDir;fs.mkdirSync(cloud,{recursive:true});
      const declaration=path.join(cloud,"session_c.session.jsonl"),events=path.join(cloud,"session_c.events.jsonl");
      fs.writeFileSync(declaration,JSON.stringify({session:{id:"session_c"},owner:{account_key:"claude:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002"},places:[]})+"\\n");
      fs.writeFileSync(events,JSON.stringify({event_id:"event_c",sequence_num:"1",created_at:"2026-10-30T12:00:00Z",payload:{type:"assistant",message:{id:"cloud-accepted",model:"claude-sonnet",usage:{input_tokens:7,output_tokens:0}}}})+"\\n");
      const forbidden=[path.join(home,".claude/projects/private.jsonl"),path.join(archive,"claude/UNSELECTED/local.jsonl")];
      for(const file of forbidden){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,"unselected source sentinel");}
      const originalRead=fs.readFileSync;fs.readFileSync=function(file,...args){if(forbidden.includes(String(file))||String(file).endsWith(".credentials.json")){blockedReads++;throw new Error("unselected source read");}return originalRead.call(this,file,...args);};
      ensureArchiveIdentity(archive);
      let pauseAtPublication=true;
      running.ctx.syncRunner=async(_root,dbPath,request)=>{
        runnerCalls++;coordinator=new SyncCoordinator({dbPath,rootDir:process.cwd(),prepareStage:db=>{
          assert.ok(db.query("SELECT path FROM claude_events").all().every(row=>row.path.startsWith(cloud)));
        },refreshDerived:()=>{throw new Error("global remap must not run for cloud-only history");},beforeIncrementalPublish:()=>{
          if(pauseAtPublication){pauseAtPublication=false;const state=readOnboarding(database);saveOnboarding(database,{...state,background:{paused:true,pausing:true}});}
        }});
        try{return await coordinator.enter(request).completion;}finally{coordinator.close();}
      };
    }
    await post("/api/setup/confirm",{});
    if(mode==="cloud")await post("/api/sync",{});
    for(let turn=0;turn<400;turn++){const sync=await(await fetch(base+"/api/sync")).json();if(runnerCalls>0&&!sync.running)break;await Bun.sleep(20);}
    assert.ok(runnerCalls>0,"accepted fresh installation must actually start the shared importer");
    const rows=running.ctx.sqlite.query("SELECT call_id,in_uncached,path FROM claude_events").all();
    assert.equal(rows.length,1,JSON.stringify({rows,sync:await(await fetch(base+"/api/sync")).json()}));assert.equal(rows[0].call_id,mode==="local"?"local-accepted":"cloud-accepted");
    assert.equal(rows[0].in_uncached,mode==="local"?11:7);
    assert.equal(blockedReads,0);
    if(mode==="cloud") {
      assert.equal(readOnboarding(database).background.paused,true);
      const refused=await fetch(base+"/api/sync",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});assert.equal(refused.status,403);
      const saved=JSON.stringify(rows);await post("/api/onboarding/background",{paused:false});await post("/api/sync",{});
      for(let turn=0;turn<400;turn++){const sync=await(await fetch(base+"/api/sync")).json();if(!sync.running)break;await Bun.sleep(20);}
      assert.equal(JSON.stringify(running.ctx.sqlite.query("SELECT call_id,in_uncached,path FROM claude_events").all()),saved);
      assert.equal(readOnboarding(database).access.localHistory,false);
    }
    running.close();console.log("AFFIRMATIVE_OK");process.exit(0);
  `);
  try {
    const child=Bun.spawn([process.execPath,script],{cwd:path.resolve(import.meta.dir,"../.."),env:{...process.env,TOKENATLAS_DB:database,TOKENATLAS_CONFIG:config,TOKENATLAS_ARCHIVE:archive,
      TOKENATLAS_LOCAL_STATE:path.join(root,"state"),USERPROFILE:home,HOME:home,APPDATA:path.join(home,"AppData/Roaming"),
      TOKENATLAS_SYNC_MINUTES:"0",TOKENATLAS_PROBE_MINUTES:"0",TOKENATLAS_GEMINI_MINUTES:"0",TOKENATLAS_MACHINE:"FIXTURE",TOKENATLAS_LOGIN:"SAMPLE",TOKENATLAS_PARSE_WORKERS:"1"},stdout:"pipe",stderr:"pipe"});
    const [code,stdout,stderr]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
    if(code!==0)throw new Error(stderr+stdout);
    expect(stdout).toContain("AFFIRMATIVE_OK");
  } finally {fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
}
test("fresh local acceptance starts a real native import and publishes its durable facts",()=>scenario("local"),60_000);
test("fresh Claude-only cloud acceptance indexes only selected cloud files and preserves publication across pause",()=>scenario("cloud"),60_000);
