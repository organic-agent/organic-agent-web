/**
 * 선택 앨범(셀렉) API — 스웨거 [Selection] 계약의 타입화
 * 위치: src/lib/api/selection.ts
 *
 * 담기는 초대받은 부부만(작가는 조회만). 중복이 하나라도 섞이거나 계약
 * 장수를 넘기면 **한 장도 담기지 않고 통째로 거절**된다 — 겹침(409)은
 * 신랑·신부가 동시에 고르다 생긴 "화면이 낡았다"는 신호라 재조회로 푼다.
 * 제출(submit) 뒤에는 담기·빼기가 잠기고, 되돌리기(withdraw)는 담당
 * 작가만 할 수 있다. 개인 갤러리는 내보내기(export)로 잠기고 부부가 직접
 * 취소(cancelSelectionExport)한다.
 */

import { isDemoActive } from "@/lib/demo/demoMode";
import { demoFetch } from "@/lib/demo/demoServer";
import { baseUrl } from "@/lib/api/baseUrl";
import { api, ApiError, apiWithHeaders } from "@/lib/api/client";
import { noteOwnRevision } from "@/lib/api/ownRevision";
import type { PhotoResponse } from "@/lib/api/photos";
import { withPreviewMode } from "@/lib/api/previewAccess";
import type { RetouchRequestItem } from "@/lib/api/retouch";
import { getAccessToken } from "@/lib/auth/tokenStore";

export type SelectedPhotoResponse = {
  /** 담은 컷의 원본 사진 — 보정본으로 담았어도 원본 정보가 실린다 */
  photo: PhotoResponse;
  /** 마지막에 담은 사람의 사용자 id — 함께 고르기에서 체크 칸 색의 기준(이슈 148). 옛 항목은 null일 수 있다 */
  addedByUserId: number | null;
  /** 보정본으로 담았으면 그 보정 항목 id, 원본이면 null */
  retouchPhotoId: number | null;
  /** 보정본의 서명 URL — 원본으로 담은 항목은 null(그때는 photo.viewUrl로 그린다) */
  resultUrl: string | null;
};

export type PhotoSelectionResponse = {
  /** 고르는 중이면 SELECTING, 작가에게 넘어갔으면 SUBMITTED */
  status: "SELECTING" | "SUBMITTED";
  maxSelectablePhotoCount: number | null;
  selectedCount: number;
  /** 더 고를 수 있는 장수 — 제한 없으면 null, 계약 축소로 이미 넘겼으면 0 */
  remainingCount: number | null;
  submittedAt: string | null;
  /** 고른 항목 — 갤러리 노출 순서 */
  photos: SelectedPhotoResponse[];
  /** 서명 URL 남은 수명(초) */
  viewUrlTtlSeconds: number;
};

/**
 * 선택 · 별점 변경 번호 — 갤러리별 비교값. 서버가 여러 대여도 같은 DB 번호를 돌려준다(서버 #351).
 * 증가 폭 · 시각으로 해석하지 않고, 이전 값과 다르면 해당 목록 전체를 다시 읽는다.
 */
export type SelectionSyncResponse = {
  /** 담기 · 빼기 · 재담기 · 제출 · 철회 · 휴지통 이동이 바꾼다 — 다르면 선택 앨범 GET */
  selectionRevision: number;
  /** 별점 변경 · 삭제가 바꾼다 — 다르면 별점 전체 목록 GET */
  ratingRevision: number;
  /** 셀렉 휴지통 이동 · 복원이 바꾼다(서버 PR 365) — 다르면 일반 사진 · 제외 목록 · 폴더 · 공유 정보를 다시 읽는다 */
  exclusionRevision: number;
};

/**
 * 변경 번호 조회 — 부부 참여자가 화면을 보는 동안 3초 간격으로 부른다(작가 · 게스트 403).
 * 처음 · 재연결 때는 번호를 먼저 읽고 목록을 읽은 뒤, 목록 적용에 성공했을 때만 그 번호를 기준값으로 둔다.
 */
export function getSelectionSync(galleryId: number): Promise<SelectionSyncResponse> {
  return api(`/api/v1/galleries/${galleryId}/selection-sync`);
}

/**
 * 선택 마감이 지나 서버가 담기 · 빼기 · 별점 · 전달을 막을 때의 오류 코드(403 "사진 선택 마감 기한이 지났습니다.").
 * 화면은 날짜로 미리 잠그지만, 판정이 어긋나는 때(마감 당일 등)는 이 코드를 받고도 잠근다.
 */
export const SELECTION_DEADLINE_PASSED = "GALLERY_403_4";

/** 선택 앨범 조회 — 갤러리를 볼 수 있는 누구나(작가는 마감 뒤에도). */
export function getPhotoSelection(
  galleryId: number,
): Promise<PhotoSelectionResponse> {
  return api(withPreviewMode(galleryId, `/api/v1/galleries/${galleryId}/photo-selection`));
}

/**
 * 사진 담기 — 부부만. 실패: 409(이미 담긴 사진 섞임) ·
 * 400(계약 장수 초과·빈 목록·PENDING 사진) — 모두 통째 거절.
 */
export async function selectPhotos(
  galleryId: number,
  photoIds: number[],
): Promise<PhotoSelectionResponse> {
  const { data, headers } = await apiWithHeaders<PhotoSelectionResponse>(`/api/v1/galleries/${galleryId}/photo-selection/photos`, {
    method: "POST",
    body: { photoIds, retouchPhotos: [] },
  });
  noteOwnRevision(galleryId, "selection", headers);
  return data;
}

/** 여러 장 빼기 — 앨범에 없는 id가 섞여도 나머지는 빠진다. */
export async function deselectPhotos(
  galleryId: number,
  photoIds: number[],
): Promise<PhotoSelectionResponse> {
  const { data, headers } = await apiWithHeaders<PhotoSelectionResponse>(`/api/v1/galleries/${galleryId}/photo-selection/photos`, {
    method: "DELETE",
    body: { photoIds },
  });
  noteOwnRevision(galleryId, "selection", headers);
  return data;
}

/** 한 장 빼기 — 앨범에 없으면 404(조용히 넘어가지 않는다). */
export function deselectPhoto(
  galleryId: number,
  photoId: number,
): Promise<void> {
  return api(
    `/api/v1/galleries/${galleryId}/photo-selection/photos/${photoId}`,
    { method: "DELETE" },
  );
}

/**
 * 제출(작가에게 전달) — 부부만. 이후 담기·빼기가 잠긴다(409). 계약 장수를 **정확히** 채워야 한다
 * (미달·초과 SELECTION_400_7, 빈 선택 SELECTION_400_6). 선택된 사진은 모두 보정 대상이고 requests에
 * 사진별 전체 문장·점 주석을 동봉한다 — 선택 제출과 첫 보정 요청이 한 트랜잭션으로 저장된다.
 */
export function submitSelection(
  galleryId: number,
  requests: RetouchRequestItem[] = [],
): Promise<PhotoSelectionResponse> {
  return api(`/api/v1/galleries/${galleryId}/photo-selection/submit`, {
    method: "POST",
    body: { requests },
  });
}

/** 계약 장수 상향 요청 — 스튜디오 초대 클라이언트만. 작가가 장수를 바꾸면 알림으로 돌아온다. */
export function requestSelectionIncrease(
  galleryId: number,
  requestedCount: number,
  message: string | null,
): Promise<void> {
  return api(`/api/v1/galleries/${galleryId}/max-selectable-increase-request`, {
    method: "POST",
    body: { requestedCount, message: message?.trim() ? message.trim() : null },
  });
}

/**
 * 선택 목록 + 보정 요청서 CSV(UTF-8 BOM, 컬럼 photo_id · filename · request · point_requests).
 * api()는 JSON만 다루므로 직접 받아 Blob으로 돌려준다. 계약 장수를 채운 뒤에만 내려받을 수 있다.
 */
export async function downloadSelectionCsv(galleryId: number): Promise<Blob> {
  // 체험(/demo) — 관문을 안 거치는 직접 fetch라 여기서 가짜 서버로 보낸다
  if (isDemoActive()) return (await demoFetch(`/api/v1/galleries/${galleryId}/photo-selection/export`, { method: "GET" })).blob();
  const headers: Record<string, string> = {};
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl()}/api/v1/galleries/${galleryId}/photo-selection/export`, { headers });
  if (!res.ok) {
    let code = "UNKNOWN";
    let message = "요청을 처리하지 못했어요 · 잠시 뒤 다시 시도해 주세요";
    try {
      const body = (await res.json()) as { code?: unknown; message?: unknown };
      if (typeof body.code === "string") code = body.code;
      if (typeof body.message === "string") message = body.message;
    } catch {
      // JSON이 아닌 실패
    }
    throw new ApiError(res.status, code, message);
  }
  return res.blob();
}

/** 제출 취소(선택 다시 열기) — 담당 작가만. 부부가 다시 고를 수 있게 된다. */
export function withdrawSelection(
  galleryId: number,
): Promise<PhotoSelectionResponse> {
  return api(`/api/v1/galleries/${galleryId}/photo-selection/withdraw`, {
    method: "POST",
  });
}

/**
 * 개인 갤러리 요청서 내보내기 취소 — 두 참여자 모두. 보정 확인 단계에서 셀렉 단계로 돌아가 다시 고르고 폴더를 정리한다.
 * 보정 메모 초안은 남는다. 실패: 409 SELECTION_409_8(보정본이 이미 올라옴) · SELECTION_409_7(내보낸 요청서 없음 — 이미 취소됨).
 */
export function cancelSelectionExport(
  galleryId: number,
): Promise<PhotoSelectionResponse> {
  return api(`/api/v1/galleries/${galleryId}/photo-selection/export/cancel`, {
    method: "POST",
  });
}
