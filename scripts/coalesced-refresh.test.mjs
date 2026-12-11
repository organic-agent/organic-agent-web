import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// 업로드 · 분석 진행 중 목록 재조회 묶기(coalescedRefresh) — 가짜 시계로 간격 · 예약 · 겹침을 확인한다.
const source = readFileSync(new URL("../src/app/(studio)/studio/gallery/[galleryId]/_shell/coalescedRefresh.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { createCoalescedRefresh, COALESCED_REFRESH_MS } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** 부를 때마다 시각을 적고, resolve를 밖에서 쥐는 refresh */
function recorder({ manual = false } = {}) {
  const starts = [];
  const resolvers = [];
  const refresh = () => {
    starts.push(Date.now());
    if (!manual) return Promise.resolve();
    return new Promise((resolve) => resolvers.push(resolve));
  };
  return { starts, resolvers, refresh };
}

test("interval is 30 seconds", () => {
  assert.equal(COALESCED_REFRESH_MS, 30_000);
});

test("first request runs now, requests inside the interval collapse into one trailing run", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const r = recorder();
  const c = createCoalescedRefresh(r.refresh, 30_000);

  c.request();
  await flush();
  assert.deepEqual(r.starts, [1_000_000]);

  for (const ms of [5_000, 5_000, 5_000]) {
    mock.timers.tick(ms);
    c.request();
    await flush();
  }
  assert.equal(r.starts.length, 1, "15초 안의 요청 3번은 바로 돌지 않는다");

  mock.timers.tick(14_999);
  await flush();
  assert.equal(r.starts.length, 1);
  mock.timers.tick(1);
  await flush();
  assert.deepEqual(r.starts, [1_000_000, 1_030_000], "마지막 시작 + 30초에 한 번만");

  mock.timers.tick(60_000);
  await flush();
  assert.equal(r.starts.length, 2, "새 요청이 없으면 더 돌지 않는다");
});

test("a request after the interval has passed runs immediately", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.after(() => mock.timers.reset());
  const r = recorder();
  const c = createCoalescedRefresh(r.refresh, 30_000);
  c.request();
  await flush();
  mock.timers.tick(31_000);
  c.request();
  await flush();
  assert.deepEqual(r.starts, [0, 31_000]);
});

test("never two runs at once; a request during a slow run follows right after it", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.after(() => mock.timers.reset());
  const r = recorder({ manual: true });
  const c = createCoalescedRefresh(r.refresh, 30_000);

  c.request();
  await flush();
  mock.timers.tick(40_000); // 응답이 40초 걸린다 — 간격보다 길다
  c.request();
  c.request();
  await flush();
  assert.equal(r.starts.length, 1, "도는 동안에는 새로 돌지 않는다");

  r.resolvers.shift()();
  await flush();
  assert.deepEqual(r.starts, [0, 40_000], "끝난 직후 한 번(간격은 이미 지남)");
  r.resolvers.shift()();
  await flush();
  mock.timers.tick(60_000);
  await flush();
  assert.equal(r.starts.length, 2);
});

test("now() cancels the trailing run and refreshes immediately", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.after(() => mock.timers.reset());
  const r = recorder();
  const c = createCoalescedRefresh(r.refresh, 30_000);
  c.request();
  await flush();
  mock.timers.tick(10_000);
  c.request(); // 30초에 예약
  await flush();
  await c.now();
  assert.deepEqual(r.starts, [0, 10_000], "예약을 기다리지 않는다");
  mock.timers.tick(40_000);
  await flush();
  assert.equal(r.starts.length, 2, "지운 예약은 다시 돌지 않는다");
});

test("now() during a run waits for it, then runs once more", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.after(() => mock.timers.reset());
  const r = recorder({ manual: true });
  const c = createCoalescedRefresh(r.refresh, 30_000);
  c.request();
  await flush();
  mock.timers.tick(2_000);
  const done = c.now();
  await flush();
  assert.equal(r.starts.length, 1);
  r.resolvers.shift()();
  await flush();
  assert.deepEqual(r.starts, [0, 2_000]);
  r.resolvers.shift()();
  await done;
});

test("a failed refresh does not stop later runs", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.after(() => mock.timers.reset());
  let calls = 0;
  const c = createCoalescedRefresh(() => {
    calls++;
    return calls === 1 ? Promise.reject(new Error("network")) : Promise.resolve();
  }, 30_000);
  c.request();
  await flush();
  mock.timers.tick(30_000);
  c.request();
  await flush();
  assert.equal(calls, 2);
});

test("dispose() drops the trailing run; resume() allows runs again", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.after(() => mock.timers.reset());
  const r = recorder();
  const c = createCoalescedRefresh(r.refresh, 30_000);
  c.request();
  await flush();
  mock.timers.tick(1_000);
  c.request();
  c.dispose();
  mock.timers.tick(60_000);
  await flush();
  assert.equal(r.starts.length, 1);
  c.request();
  await flush();
  assert.equal(r.starts.length, 1, "떠난 뒤에는 돌지 않는다");
  c.resume();
  c.request();
  await flush();
  assert.equal(r.starts.length, 2);
});
