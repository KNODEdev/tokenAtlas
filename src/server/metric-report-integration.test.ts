import { test, expect } from "bun:test";
import fs from "node:fs";
import path from "node:path";
test("canonical prepared capacity and timing produce the same immutable report in API and public export", () => {
  fs.mkdirSync(path.resolve("TMP"), { recursive: true });
  const root = fs.mkdtempSync(path.resolve("TMP/metrics-integration-"));
  const script = String.raw`
    const { createOnboardingPreviewFixture } = await import('./scripts/lib/onboarding-preview-fixture.ts');
    const fixture = await createOnboardingPreviewFixture(${JSON.stringify(root)}, { metrics: true });
    try {
      const access=await import("./src/config/onboarding.ts");const initial=access.readOnboarding(fixture.database);access.saveOnboarding(fixture.database,{...initial,required:false,legacy:false,confirmedAt:new Date().toISOString(),access:{localHistory:true,cloudHistory:false,accountLimits:false,prices:false},background:{paused:false,pausing:false}});
      const { Database } = await import('./src/db/sqlite.ts');
      const { exportMetricPackage, verifyMetricReport, metricReportRoot, metricHash } = await import('./src/server/metric-report-store.ts');
      const fs = await import('node:fs');
      const pkg = exportMetricPackage(fixture.database, {account:'codex1',provider:'codex'});
      const latest = pkg.reports.find(r=>r.reportId===pkg.latest);
      const response = await fixture.stateApi(new Request('http://127.0.0.1/api/metric-report?account=codex1&provider=codex'));
      const api = await response.json();
      const listResponse = await fixture.stateApi(new Request('http://127.0.0.1/api/metric-reports?account=codex1&provider=codex'));
      const list = await listResponse.json();
      const historyMatches = metricHash(list.history) === metricHash(pkg.history);
      const originalCount = pkg.reports.filter(report => report.revision === 1).length;
      const corrected = pkg.reports.find(report => report.revision > 1);
      const historyEditions = pkg.history.series.length === 3 && pkg.history.series.every(series =>
        series.original.length === originalCount && series.latest.length === originalCount && corrected
        && series.original.some(point => point.reportId === corrected.supersedes)
        && !series.original.some(point => point.reportId === corrected.reportId)
        && series.latest.some(point => point.reportId === corrected.reportId)
        && !series.latest.some(point => point.reportId === corrected.supersedes)
        && series.latest.at(-1)?.reportId === pkg.latest);
      const historyHashes = list.reports.every(report => pkg.reports.find(candidate => candidate.reportId === report.reportId)?.contentHash === report.contentHash);
      const db = new Database(fixture.database,{readonly:true});
      const accounts=JSON.parse(fs.readFileSync(${JSON.stringify(root)}+'/config/accounts.json','utf8'));
      const {accountResolverOf}=await import('./src/server/account-scope.ts');
      const {readModeSpeedHours}=await import('./src/server/model-speed-read.ts');
      const {modelSpeedSeries}=await import('./src/server/model-speed.ts');
      const canonical=modelSpeedSeries(readModeSpeedHours(db,accountResolverOf({sqlite:db,accounts}),'codex','codex1',{since:'2026-10-24',until:'2026-10-30'}).hours,'day');
      const candidate=canonical.find(m=>m.model===latest.metrics[1].cohort.model&&m.speed===latest.metrics[1].cohort.mode&&(m.effort??null)===latest.metrics[1].cohort.effort);
      const {collectMetricEvidence}=await import('./src/server/metric-report-producer.ts');
      const active={...fixture.context,dbPath:fixture.database};
      const {readRefreshCheck}=await import('./src/server/read-refresh.ts');
      const {readRefreshDecision}=await import('./src/shared/read-refresh.ts');
      const {markMetricReportFreshness}=await import('./src/server/metric-report-store.ts');
      const {metricDependencyStamp}=await import('./src/server/metric-report-freshness.ts');
      const tracked='/api/metric-report?account=codex1&provider=codex',refreshUrl=new URL('http://127.0.0.1/api/sync');refreshUrl.searchParams.set('read_paths',JSON.stringify([tracked]));
      const oldRefresh=readRefreshCheck(active,refreshUrl);
      markMetricReportFreshness(fixture.database,latest.reportId,metricDependencyStamp(active,latest.reportAsOf,{account:'codex1',provider:'codex'}));
      refreshUrl.searchParams.set('read_cursor',String(oldRefresh.cursor));const nextRefresh=readRefreshCheck(active,refreshUrl),refreshDecision=readRefreshDecision(oldRefresh,nextRefresh);
      const publicationRefresh=refreshDecision.changed&&!refreshDecision.refresh?.unchanged.includes(tracked)&&oldRefresh.cursor===nextRefresh.cursor;
      const sourceDb=active.sqlite,query=sourceDb.query.bind(sourceDb);let guardedReads=0;
      sourceDb.query=(sql,...args)=>{if(/\bFROM\s+(events|claude_events|response_time_turns)\b/i.test(sql))throw new Error('Unexpected raw scan '+sql);guardedReads++;return query(sql,...args);};
      let forbiddenCaught=false;try{sourceDb.query("SELECT * FROM events LIMIT 1");}catch{forbiddenCaught=true;}
      let frozen;try{frozen=await collectMetricEvidence(active,{account:'codex1',provider:'codex',asOf:'2026-10-31T00:00:00.000Z'});}finally{sourceDb.query=query;}
      fs.writeFileSync(${JSON.stringify(root)}+'/config/plans.json',JSON.stringify(active.plans));fs.writeFileSync(${JSON.stringify(root)}+'/config/plans-catalog.json',JSON.stringify(active.plansCatalog));
      active.plansCatalog=(await import('./src/server/plans-catalog.ts')).loadPlansCatalog();active.plans=(await import('./src/server/plans.ts')).loadPlans();active.cycles=(await import('./src/server/cycles.ts')).loadCycles();
      const {advanceCapacityCycleResults:prepareCapacity}=await import('./src/server/capacity-cycle-producer.ts');
      for(let i=0;i<200;i++){const progress=prepareCapacity(active,{limit:128,budgetMs:1000});if(!progress?.pending)break;if(i===199)throw new Error('Auto fixture dependencies did not settle');}
      const futureRows=sourceDb.query("SELECT provider,account,counter,window_id,body FROM capacity_cycle_results WHERE account='codex1' AND window_minutes=10080 AND body IS NOT NULL").all().filter(r=>Date.parse(JSON.parse(r.body).reset)>Date.parse('2026-10-31T00:00:00.000Z'));
      const beforeFuture=await collectMetricEvidence(active,{account:'codex1',provider:'codex',asOf:'2026-10-31T00:00:00.000Z'});
      for(const row of futureRows){const value=JSON.parse(row.body);value.end='2026-11-01T12:00:00.000Z';value.usage.api_standard+=9999;value.usage.api_normalized=(value.usage.api_normalized??0)+9999;sourceDb.query("UPDATE capacity_cycle_results SET body=? WHERE provider=? AND account=? AND counter=? AND window_id=?").run(JSON.stringify(value),row.provider,row.account,row.counter,row.window_id);}
      const afterFuture=await collectMetricEvidence(active,{account:'codex1',provider:'codex',asOf:'2026-10-31T00:00:00.000Z'});
      const futureCutoffStable=metricHash(beforeFuture)===metricHash(afterFuture);
      for(const row of futureRows)sourceDb.query("UPDATE capacity_cycle_results SET body=? WHERE provider=? AND account=? AND counter=? AND window_id=?").run(row.body,row.provider,row.account,row.counter,row.window_id);
      const {advanceMetricReports:advance}=await import('./src/server/metric-report-producer.ts');
      const {bumpMetricDependencyDays}=await import('./src/db/metric-report-dependencies.ts');
      const {listMetricReports}=await import('./src/server/metric-report-store.ts');
      const time=Date.parse('2026-10-31T00:00:00Z');
      await advance(fixture.database,sourceDb,active.accounts,active.rateCards,time);
      await advance(fixture.database,sourceDb,active.accounts,active.rateCards,time+60000);
      const unchangedIndex=fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      bumpMetricDependencyDays(sourceDb,'model_speed_hours',['2026-10-31T12:00:00Z']);
      await advance(fixture.database,sourceDb,active.accounts,active.rateCards,time+120000);
      await advance(fixture.database,sourceDb,active.accounts,active.rateCards,time+180000);
      const newDayUnchanged=unchangedIndex===fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      const oldBefore=listMetricReports(fixture.database,{account:'codex1',provider:'codex'}).reports.filter(r=>r.reportAsOf==='2026-10-30T00:00:00.000Z')[0].revision;
      sourceDb.query("UPDATE model_speed_hours SET timed_long_ms=timed_long_ms+2000,timed_ms=timed_ms+2000 WHERE hour>=? AND hour<?").run(Date.parse('2026-10-23')/3600000,Date.parse('2026-10-24')/3600000);
      bumpMetricDependencyDays(sourceDb,'model_speed_hours',['2026-10-23T12:00:00Z']);
      for(let i=4;i<8;i++)await advance(fixture.database,sourceDb,active.accounts,active.rateCards,time+i*60000);
      const oldAfter=listMetricReports(fixture.database,{account:'codex1',provider:'codex'}).reports.filter(r=>r.reportAsOf==='2026-10-30T00:00:00.000Z')[0].revision;
      const enabledIndex=fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      await advance(fixture.database,sourceDb,active.accounts,active.rateCards,Date.parse('2026-11-02'));
      const enabledCaptured=enabledIndex!==fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      const gate=await import('./src/config/onboarding.ts'),enabled=gate.readOnboarding(fixture.database);
      const gatedIndex=fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      gate.saveOnboarding(fixture.database,{...enabled,background:{paused:true,pausing:false}});
      await advance(fixture.database,sourceDb,active.accounts,active.rateCards,Date.parse('2026-11-03'));
      const pausedGateUnchanged=gatedIndex===fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      gate.saveOnboarding(fixture.database,{...enabled,access:{...enabled.access,localHistory:false,cloudHistory:false},background:{paused:false,pausing:false}});
      await advance(fixture.database,sourceDb,active.accounts,active.rateCards,Date.parse('2026-11-04'));
      const deniedGateUnchanged=gatedIndex===fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      gate.saveOnboarding(fixture.database,enabled);
      const {loadPeriods,replaceDeclaredPeriods,PLAN_PERIODS}=await import('./src/db/period-store.ts');
      const {evaluateMetricEvidence}=await import('./src/shared/metric-report-method.ts');
      const originalPeriods=loadPeriods(sourceDb,PLAN_PERIODS).filter(p=>p.origin==='declared');
      const other=originalPeriods.filter(p=>p.subject!=='codex1'),own=originalPeriods.find(p=>p.subject==='codex1');
      const rangesBefore=sourceDb.query("SELECT count(*) n FROM analysis_source_revisions WHERE source='metric_period_ranges'").get().n;
      sourceDb.query("UPDATE capacity_cycle_results SET body=NULL WHERE account='codex1'").run();
      replaceDeclaredPeriods(sourceDb,PLAN_PERIODS,[...other,{...own,until:'2026-10-24T00:00:00.000Z'},{...own,from:'2026-10-24T00:00:00.000Z',until:null,value:'unknown-dated-plan'}]);
      const changedEvidence=await collectMetricEvidence(active,{account:'codex1',provider:'codex',asOf:'2026-10-31T00:00:00.000Z'});
      const changedMetric=evaluateMetricEvidence(changedEvidence)[1];
      const rangeClocks=sourceDb.query("SELECT bucket FROM analysis_source_revisions WHERE source='metric_period_ranges'").all();
      const paused = await import('./src/config/onboarding.ts');
      const { advanceMetricReports } = await import('./src/server/metric-report-producer.ts');
      const state=paused.readOnboarding(fixture.database);
      paused.saveOnboarding(fixture.database,{...state,background:{paused:true,pausing:false}});
      const before=fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      await advanceMetricReports(fixture.database,db,active.accounts,active.rateCards,Date.parse('2026-11-05'));
      const after=fs.readFileSync(metricReportRoot(fixture.database)+'/index.json','utf8');
      db.close();
      for(const report of pkg.reports)verifyMetricReport(fixture.database,report.reportId);
      console.log('METRIC_INTEGRATION='+JSON.stringify({reports:pkg.reports.length,historyMatches,historyEditions,historyHashes,latestAsOf:latest.reportAsOf,apiEqual:metricHash(api.report)===metricHash(latest),publicThroughput:latest.metrics[1].value,canonicalThroughput:candidate.total.long_out*1000/candidate.total.long_ms,measured:latest.metrics[2].counts.current,ttft:latest.metrics[2].value,capacity:latest.metrics[0].value,correction:pkg.reports.some(r=>r.supersedes),pausedUnchanged:before===after,guardedReads,planChangeComparable:changedMetric.comparable,rangeClocks:rangeClocks.length,rangesBefore,planCurrentCalls:changedMetric.counts.current,planPreviousCalls:changedMetric.counts.previous,noCapacityWindows:changedEvidence.capacity.length===0,publicationRefresh,futureCutoffStable,futureRows:futureRows.length,newDayUnchanged,historicalCorrected:oldAfter>oldBefore,forbiddenCaught,enabledCaptured,pausedGateUnchanged,deniedGateUnchanged}));
    } finally {await fixture.close();}
  `;
  try {
    const run = Bun.spawnSync([process.execPath, "-e", script], {
      cwd: path.resolve("."),
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = run.stdout.toString(),
      stderr = run.stderr.toString();
    expect(run.exitCode, stderr + stdout).toBe(0);
    const line = stdout
      .split(/\r?\n/)
      .find((s) => s.startsWith("METRIC_INTEGRATION="));
    expect(line).toBeDefined();
    const result = JSON.parse(line!.slice("METRIC_INTEGRATION=".length));
    expect(result.reports).toBeGreaterThanOrEqual(3);
    expect(result.historyMatches).toBe(true);
    expect(result.historyEditions).toBe(true);
    expect(result.historyHashes).toBe(true);
    expect(result.latestAsOf).toBe("2026-10-31T00:00:00.000Z");
    expect(result.apiEqual).toBe(true);
    expect(result.publicThroughput).toBe(result.canonicalThroughput);
    expect(result.measured).toBeGreaterThanOrEqual(30);
    expect(result.ttft).toBe(0.8);
    expect(result.capacity).toBeGreaterThan(0);
    expect(result.correction).toBe(true);
    expect(result.pausedUnchanged).toBe(true);
    expect(result.publicationRefresh).toBe(true);
    expect(result.futureRows).toBeGreaterThan(0);
    expect(result.futureCutoffStable).toBe(true);
    expect(result.forbiddenCaught).toBe(true);
    expect(result.enabledCaptured).toBe(true);
    expect(result.pausedGateUnchanged).toBe(true);
    expect(result.deniedGateUnchanged).toBe(true);
    expect(result.newDayUnchanged).toBe(true);
    expect(result.historicalCorrected).toBe(true);
    expect(result.guardedReads).toBeGreaterThan(0);
    expect(result.planChangeComparable).toBe(false);
    expect(result.rangeClocks).toBeGreaterThan(result.rangesBefore);
    expect(result.planCurrentCalls).toBeGreaterThanOrEqual(30);
    expect(result.planPreviousCalls).toBeGreaterThanOrEqual(30);
    expect(result.noCapacityWindows).toBe(true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 60000);
