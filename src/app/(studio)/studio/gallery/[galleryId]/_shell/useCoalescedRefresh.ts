"use client";

/**
 * 목록 재조회 묶기 훅 — coalescedRefresh를 화면 수명에 붙인다
 * 위치: src/app/(studio)/studio/gallery/[galleryId]/_shell/useCoalescedRefresh.ts
 *
 * 늘 최신 refresh를 부르도록 ref에 담고, 화면을 떠나면 예약을 지운다.
 * 작가 1단계(page.tsx)와 개인 갤러리 업로드(usePersonalUpload)가 같이 쓴다.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { COALESCED_REFRESH_MS, createCoalescedRefresh, type CoalescedRefresh } from "./coalescedRefresh";

export function useCoalescedRefresh(
  refresh: () => Promise<void>,
  intervalMs: number = COALESCED_REFRESH_MS,
): Pick<CoalescedRefresh, "request" | "now"> {
  const refreshRef = useRef(refresh);
  const coalescedRef = useRef<CoalescedRefresh | null>(null);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);
  useEffect(() => {
    const coalesced = createCoalescedRefresh(() => refreshRef.current(), intervalMs);
    coalescedRef.current = coalesced;
    return () => {
      coalesced.dispose();
      if (coalescedRef.current === coalesced) coalescedRef.current = null;
    };
  }, [intervalMs]);
  const request = useCallback(() => coalescedRef.current?.request(), []);
  // 붙기 전(첫 effect 전)에 부르면 묶지 않고 바로 읽는다
  const now = useCallback(() => coalescedRef.current?.now() ?? refreshRef.current(), []);
  return useMemo(() => ({ request, now }), [request, now]);
}
