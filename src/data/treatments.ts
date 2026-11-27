// 자주 쓰는 처치 — 전체 순서를 로컬에 저장(드래그 정렬 + 사용자 추가).
import { treatmentTemplates } from './mock'

const LS_KEY = 'naum.treatorder'
// 보건교사가 삭제한 기본 템플릿 — 숨김 목록(없으면 로드 시 자동 보강돼 다시 살아나므로 따로 기억).
const HIDE_KEY = 'naum.treathidden'

export function loadHiddenTreats(): string[] {
  try {
    const a = JSON.parse(localStorage.getItem(HIDE_KEY) || 'null')
    if (Array.isArray(a)) return a.filter((x) => typeof x === 'string')
  } catch {
    /* ignore */
  }
  return []
}

export function saveHiddenTreats(list: string[]) {
  try {
    localStorage.setItem(HIDE_KEY, JSON.stringify(Array.from(new Set(list))))
  } catch {
    /* ignore */
  }
}

/** 저장된 처치 순서(없으면 기본 템플릿). 코드 기본 항목 누락분은 '기타' 앞에 보강(단, 숨김 처리된 건 제외). */
export function loadTreatments(): string[] {
  let order: string[] = []
  try {
    const a = JSON.parse(localStorage.getItem(LS_KEY) || 'null')
    if (Array.isArray(a)) order = a.filter((x) => typeof x === 'string')
    // 체온만 재던 시절의 칩 이름을 새 이름으로 읽는다 (요청 9/22 — 활력징후로 확장)
    order = order.map((t) => (t === '체온 측정' ? '활력징후' : t))
  } catch {
    /* ignore */
  }
  const hidden = loadHiddenTreats()
  if (!order.length) return treatmentTemplates.filter((t) => !hidden.includes(t))
  order = order.filter((t) => !hidden.includes(t))
  treatmentTemplates.forEach((t) => {
    if (order.includes(t) || hidden.includes(t)) return // 삭제한 기본 항목은 되살리지 않음
    const etcIdx = order.indexOf('기타')
    if (t === '기타' || etcIdx < 0) order.push(t)
    else order.splice(etcIdx, 0, t)
  })
  return order
}

export function saveTreatments(list: string[]) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list))
  } catch {
    /* ignore */
  }
}

/* ───────────── 부위 선택형(인체도) 처치 ─────────────
 * 지혈·밴드·소독처럼 "어디에" 처치했는지 인체도로 기록하는 처치 목록.
 * 보건교사가 처치 추가 시 "부위 선택 포함"을 켜면 이 목록에 등록 → 해당 칩이 인체도를 띄운다.
 * 예: 타박상 → "냉·온 찜질 (오른무릎)". 기본값에 냉·온 찜질을 포함해 바로 쓸 수 있게 한다.
 * 저장이 한 번이라도 되면 그 목록이 기본값을 대체(빌트인 해제도 가능). */
const SITE_KEY = 'naum.treatsites'
const BUILTIN_SITE_TREATS = ['지혈', '밴드·소독', '냉·온 찜질']

export function loadSiteTreats(): string[] {
  try {
    const a = JSON.parse(localStorage.getItem(SITE_KEY) || 'null')
    if (Array.isArray(a)) return a.filter((x) => typeof x === 'string')
  } catch {
    /* ignore */
  }
  return [...BUILTIN_SITE_TREATS]
}

export function saveSiteTreats(list: string[]) {
  try {
    localStorage.setItem(SITE_KEY, JSON.stringify(Array.from(new Set(list))))
  } catch {
    /* ignore */
  }
}
