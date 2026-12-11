/**
 * 목록 재조회 묶기 — 업로드 · 분석 진행 중의 "목록 다시 읽기" 요청을 최소 간격으로 합친다
 * 위치: src/app/(studio)/studio/gallery/[galleryId]/_shell/coalescedRefresh.ts
 *
 * 업로드 50장 묶음마다, 임베딩 수가 바뀔 때마다 전체 목록을 다시 읽으면 수천 장에서 같은 목록을 수백 번 받는다.
 * request()는 마지막 실행에서 간격이 지났고 도는 것이 없으면 바로 돌고, 아니면 뒤에 한 번만 예약한다
 * (마지막 시작 + 간격, 또는 도는 것이 끝난 직후 중 늦은 쪽). 예약 중에 온 요청은 그 한 번에 흡수된다 —
 * 마지막 변화도 늦어도 간격 뒤에는 화면에 들어온다. now()는 예약을 지우고 바로 돈다(업로드 끝 · 분석 끝).
 * 한 번에 하나만 돈다. 순수 모듈 — 화면에 기대지 않는다(훅은 useCoalescedRefresh).
 */

/** 업로드 · 분석 진행 중 목록 재조회의 최소 간격 */
export const COALESCED_REFRESH_MS = 30_000;

export type CoalescedRefresh = {
  /** 진행 중 변화 — 간격 안이면 뒤에 한 번으로 합친다 */
  request: () => void;
  /** 끝난 순간 — 예약을 지우고 바로(도는 것이 있으면 그 뒤에 바로) 읽는다 */
  now: () => Promise<void>;
  /** 화면을 떠날 때 — 예약을 지우고 더 돌지 않는다 */
  dispose: () => void;
  /** 다시 붙을 때(개발 모드의 effect 재실행) */
  resume: () => void;
};

export function createCoalescedRefresh(
  refresh: () => Promise<void>,
  intervalMs: number = COALESCED_REFRESH_MS,
  clock: () => number = () => Date.now(),
): CoalescedRefresh {
  let lastStart = Number.NEGATIVE_INFINITY;
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = false;
  let stopped = false;

  function cancelTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function run(): Promise<void> {
    lastStart = clock();
    const current = refresh()
      .catch(() => {
        // 다음 갱신 때 다시
      })
      .finally(() => {
        inFlight = null;
        afterRun();
      });
    inFlight = current;
    return current;
  }

  function schedule() {
    if (stopped || timer !== null || inFlight) return;
    const wait = lastStart + intervalMs - clock();
    if (wait <= 0) {
      void run();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      if (inFlight) {
        pending = true;
        return;
      }
      void run();
    }, wait);
  }

  function afterRun() {
    if (stopped || !pending) return;
    pending = false;
    schedule();
  }

  return {
    request() {
      if (stopped) return;
      if (inFlight) {
        pending = true;
        return;
      }
      schedule();
    },
    async now() {
      if (stopped) return;
      cancelTimer();
      pending = false;
      while (inFlight) {
        await inFlight;
        cancelTimer();
        pending = false;
      }
      if (stopped) return;
      await run();
    },
    dispose() {
      stopped = true;
      pending = false;
      cancelTimer();
    },
    resume() {
      stopped = false;
    },
  };
}
