/**
 * 내 쓰기가 올린 변경 번호 — 함께 고르기 동기화가 자기 변경 때문에 목록을 다시 읽지 않게
 * 위치: src/lib/api/ownRevision.ts
 *
 * 서버는 별점 · 담기 · 빼기 응답 헤더(Sync-Revision-Before/After)에 그 쓰기가 올린 번호의 전후를 싣는다.
 * before 다음부터 after까지는 모두 이 쓰기의 것이라, 동기화 훅은 아는 번호가 before와 같을 때만 after로 옮긴다
 * (다르면 그 사이에 상대 변경이 있을 수 있으니 그대로 두고 다음 조회에서 목록을 읽는다). 번호가 바뀌지 않은 쓰기에는 헤더가 없다.
 */

export type OwnRevisionKind = "rating" | "selection";
type Listener = (galleryId: number, kind: OwnRevisionKind, before: number, after: number) => void;

const listeners = new Set<Listener>();

export function subscribeOwnRevision(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function noteOwnRevision(galleryId: number, kind: OwnRevisionKind, headers: Headers): void {
  const before = headers.get("Sync-Revision-Before");
  const after = headers.get("Sync-Revision-After");
  if (before === null || after === null) return;
  const b = Number(before);
  const a = Number(after);
  if (!Number.isSafeInteger(b) || !Number.isSafeInteger(a) || a <= b) return;
  for (const listener of listeners) listener(galleryId, kind, b, a);
}
