// 업데이트 안내(What's New) — 새 버전 배포 시 다음 로그인/시작 때 1회 안내.
//  버전 문자열을 올리면 전 사용자에게 다시 1회 표시된다(로컬에 '본 버전' 저장).
export const UPDATE_VERSION = '2026-11-27'
export const UPDATE_TITLE = '업데이트 안내'

export interface UpdateItem { icon: string; title: string; text: string }

export const UPDATE_ITEMS: UpdateItem[] = [
  {
    icon: 'ti-body-scan',
    title: '처치에 ‘부위 선택(인체도)’ 추가',
    text: '처치를 추가할 때 “부위 선택(인체도) 포함”을 켜면, 지혈·밴드처럼 인체도에서 처치 부위를 골라 “○○ (오른무릎)” 형태로 기록돼요. 타박상에 자주 쓰는 ‘냉·온 찜질’은 기본으로 부위 선택형이라 바로 쓸 수 있어요. 부위 선택 화면 아래 “부위 선택 해제”로 단순 처치로 되돌릴 수도 있어요.',
  },
  {
    icon: 'ti-pencil',
    title: '처치 목록 편집·삭제',
    text: '처치 영역의 “목록 편집”을 누르면 칩마다 ✕가 생겨, 자주 안 쓰는 처치를 목록에서 삭제할 수 있어요. 드래그로 순서도 바꿀 수 있고, 삭제한 항목은 다시 “추가”하면 되살아나요. (이 기기에 저장)',
  },
  {
    icon: 'ti-login-2',
    title: '자동 로그인 안정화',
    text: '컴퓨터를 껐다 켠 뒤 처음 접속할 때 로그인 화면으로 튕기던 문제를 고쳤어요. “로그인 상태 유지”가 켜져 있으면, 네트워크가 늦게 연결돼도 콘솔이 바로 열리고 연결되면 자동으로 동기화돼요.',
  },
]

const LS = 'naum.seenUpdate'

/** 아직 이 버전 안내를 안 본 사용자면 true. */
export function shouldShowUpdate(): boolean {
  try {
    return localStorage.getItem(LS) !== UPDATE_VERSION
  } catch {
    return false
  }
}

/** 안내를 봤다고 저장(다음부터 안 뜸). */
export function markUpdateSeen(): void {
  try {
    localStorage.setItem(LS, UPDATE_VERSION)
  } catch {
    /* ignore */
  }
}
