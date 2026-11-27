import { useMemo, useState } from 'react'
import {
  DISEASE_CATEGORIES,
  ESCORTS,
  classLabel,
  guardianPhone,
  recentVisitHint,
  suggestDiseases,
  tileById,
  symptomTiles,
  treatmentTemplates,
} from '../data/mock'
import {
  loadTreatments,
  saveTreatments,
  loadSiteTreats,
  saveSiteTreats,
  loadHiddenTreats,
  saveHiddenTreats,
} from '../data/treatments'
import { aiTriage, aiConfigured } from '../data/aiTriage'
import AiSettingsModal from './AiSettingsModal'
import VitalsModal from './VitalsModal'
import VitalsEditModal from './VitalsEditModal'
import ObservePickerModal from './ObservePickerModal'
import VisitHistoryModal, { type VisitHistoryEntry } from './VisitHistoryModal'
import BodyMapModal from './BodyMapModal'
import ItemPickerModal from './ItemPickerModal'
import { loadMeds, saveMeds } from '../data/meds'
import { loadSupplies, saveSupplies } from '../data/supplies'
import { blockPii } from '../data/piiGuard'
import { getSchool } from '../data/school'
import { busanSchools } from '../data/busanSchools'
import { teacherOf, staffById } from '../data/teacherRoster'
import { useVisits } from '../store/visits'
import { VITALS_LABEL, hasVitals, vitalsSummary, vitalsFromLegacyTreatments } from '../data/vitals'
import type { Disease, Outcome, Visit, Vitals } from '../types'

const OUTCOMES: Outcome[] = ['교실 복귀', '귀가', '병원 이송', '관찰']

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/**
 * 처치 폼. 통합 콘솔의 가운데와 단독 라우트에서 공용.
 * 완료/저장 후 onDone(visitId, wasFollowup)을 호출해 다음 대상 선택을 부모에 위임.
 */
export default function TreatPanel({
  visit,
  onDone,
}: {
  visit: Visit
  onDone: (visitId: string, wasFollowup: boolean) => void
}) {
  const { completeVisit, updateVisit, deleteVisit, studentOf, visits } = useVisits()
  const student = studentOf(visit.id)
  const isDone = visit.status === 'done'

  // 최근 방문(이전 종료 방문 우선, 없으면 합성 힌트) + 학부모 연락처
  const recentVisit = useMemo(() => {
    if (!student) return null
    const mine = visits
      .filter((v) => v.id !== visit.id && v.status === 'done' && studentOf(v.id)?.id === student.id)
      .sort((a, b) => (b.treatedAt ?? b.createdAt) - (a.treatedAt ?? a.createdAt))
    const v0 = mine[0]
    if (v0) {
      const prim = v0.diseases.find((d) => d.isPrimary) ?? v0.diseases[0]
      const d = new Date(v0.treatedAt ?? v0.createdAt)
      return `${d.getMonth() + 1}/${d.getDate()} ${prim?.name ?? '방문'} · ${v0.outcome ?? '교실 복귀'}`
    }
    return recentVisitHint(student)
  }, [student, visits, visit.id, studentOf])

  // 전체 방문 기록(실제 종료 방문만) — 이름 클릭 시 증상·처치까지 모두 표시
  const history = useMemo<VisitHistoryEntry[]>(() => {
    if (!student) return []
    return visits
      .filter((v) => v.status === 'done' && studentOf(v.id)?.id === student.id)
      .sort((a, b) => (b.treatedAt ?? b.createdAt) - (a.treatedAt ?? a.createdAt))
      .map((v) => ({
        id: v.id,
        when: v.treatedAt ?? v.createdAt,
        symptoms: (v.symptomTileIds ?? []).map((id) => tileById(id)?.label ?? id),
        diseases: v.diseases.map((d) => d.name),
        treatments: v.treatments ?? [],
        outcome: v.outcome,
        vitalsText: hasVitals(v.vitals) ? vitalsSummary(v.vitals) ?? undefined : undefined,
      }))
  }, [student, visits, studentOf])

  const phone = student ? guardianPhone(student) : null
  const teacher = student && !visit.isStaff ? teacherOf(student.grade, student.classNo) : undefined
  const staffRole = visit.isStaff && student ? staffById(student.id)?.role : undefined

  const initial = visit.diseases.length
    ? visit.diseases
    : suggestDiseases(visit.symptomTileIds)

  const [diseases, setDiseases] = useState<Disease[]>(initial)
  const [treatments, setTreatments] = useState<string[]>(visit.treatments)
  const [treatOrder, setTreatOrder] = useState<string[]>(() => loadTreatments())
  const [addingTreat, setAddingTreat] = useState(false)
  const [newTreat, setNewTreat] = useState('')
  const [addSite, setAddSite] = useState(false) // 처치 추가 시 "부위 선택(인체도) 포함" 여부
  const [siteTreats, setSiteTreats] = useState<string[]>(() => loadSiteTreats()) // 부위 선택형 처치 목록(편집 가능)
  const [treatEdit, setTreatEdit] = useState(false) // 처치 목록 편집(칩 삭제) 모드
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [memo, setMemo] = useState('')
  // AI 추천 상태
  const [aiBusy, setAiBusy] = useState(false)
  const [aiErr, setAiErr] = useState('')
  const [aiAlert, setAiAlert] = useState<string | null>(null)
  const [aiTreats, setAiTreats] = useState<string[]>([])
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false)
  const [vitalsOpen, setVitalsOpen] = useState(false)
  const [vitalsEditOpen, setVitalsEditOpen] = useState(false)
  // 활력징후 — 구조화해 보관한다. 옛 기록("체온 측정 37.5℃")은 체온만 복원해 이어 쓴다.
  const [vitals, setVitals] = useState<Vitals | null>(
    () => visit.vitals ?? vitalsFromLegacyTreatments(visit.treatments))
  const [observeOpen, setObserveOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false) // 이름 클릭 → 전체 방문 기록
  const [symOpen, setSymOpen] = useState(false) // 증상 추가·수정 패널(키오스크 오입력 정정)
  const [timeOpen, setTimeOpen] = useState(false) // 입실·퇴실 시각 수정(당일 누락분 사후 입력)
  const [timeIn, setTimeIn] = useState('')
  const [timeOut, setTimeOut] = useState('')
  const [bodyMapKind, setBodyMapKind] = useState<string | null>(null) // 부위 선택 대상 처치(지혈/밴드·소독)
  const [medOpen, setMedOpen] = useState(false) // 투약 약 선택 모달
  const [supplyOpen, setSupplyOpen] = useState(false) // 위생용품·비품 선택 모달
  const [observeMinutes, setObserveMinutes] = useState(visit.observeUntil ? Math.max(10, Math.round((visit.observeUntil - (visit.treatedAt ?? Date.now())) / 60000)) : 30)
  const [outcome, setOutcome] = useState<Outcome>(visit.outcome ?? '교실 복귀')
  const [escort, setEscort] = useState<string[]>(visit.escort ?? ['보건교사'])
  const [transport, setTransport] = useState<'자가' | '119'>(visit.transport ?? '119')
  const [handoff, setHandoff] = useState<boolean>(visit.guardianHandoff ?? false)

  function setPrimary(idx: number) {
    setDiseases((p) => p.map((d, i) => ({ ...d, isPrimary: i === idx })))
  }
  function patchDisease(idx: number, patch: Partial<Disease>) {
    setDiseases((p) => p.map((d, i) => (i === idx ? { ...d, ...patch } : d)))
  }
  function removeDisease(idx: number) {
    setDiseases((p) => {
      const next = p.filter((_, i) => i !== idx)
      if (next.length && !next.some((d) => d.isPrimary)) next[0].isPrimary = true
      return next
    })
  }
  function addDisease() {
    setDiseases((p) => [...p, { name: '', category: '기타', isPrimary: p.length === 0 }])
  }
  function toggleTreatment(t: string) {
    setTreatments((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]))
  }
  function confirmAddTreat() {
    const t = newTreat.trim()
    if (!t) return
    if (blockPii(t)) return // 처치명은 클라우드로 감 — 개인정보 차단
    const hidden = loadHiddenTreats()
    if (hidden.includes(t)) saveHiddenTreats(hidden.filter((x) => x !== t)) // 숨겼던 기본 항목을 다시 추가 → 숨김 해제
    if (!treatOrder.includes(t)) {
      const next = [...treatOrder]
      const etcIdx = next.indexOf('기타')
      if (etcIdx >= 0) next.splice(etcIdx, 0, t)
      else next.push(t)
      setTreatOrder(next)
      saveTreatments(next)
    }
    // "부위 선택 포함"을 켰으면 부위 선택형으로 등록 → 칩이 인체도를 띄우고, 바로 부위 선택 화면을 연다.
    if (addSite) {
      setTreatSite(t, true)
      if (!treatments.includes(t)) setTreatments((p) => [...p, t])
      setBodyMapKind(t)
    } else if (!treatments.includes(t)) {
      setTreatments((p) => [...p, t])
    }
    setNewTreat('')
    setAddSite(false)
    setAddingTreat(false)
  }
  function moveTreat(to: number) {
    const from = dragIdx
    setDragIdx(null)
    if (from === null || from === to) return
    setTreatOrder((prev) => {
      const next = [...prev]
      const [m] = next.splice(from, 1)
      next.splice(to, 0, m)
      saveTreatments(next)
      return next
    })
  }
  // 처치 목록에서 칩 삭제(이 기기). 기본 템플릿은 숨김 목록에 넣어 재시작 후 다시 살아나지 않게 한다.
  function deleteTreat(t: string) {
    setTreatOrder((prev) => {
      const next = prev.filter((x) => x !== t)
      saveTreatments(next)
      return next
    })
    setTreatments((p) => p.filter((x) => x !== t && !x.startsWith(`${t} (`))) // 이 방문의 선택/부위도 정리
    if (siteTreats.includes(t)) setTreatSite(t, false) // 부위 선택형이었으면 해제
    if (treatmentTemplates.includes(t)) saveHiddenTreats([...loadHiddenTreats(), t]) // 기본 템플릿은 숨김
  }
  function toggleEscort(e: string) {
    setEscort((p) => (p.includes(e) ? p.filter((x) => x !== e) : [...p, e]))
  }

  // AI: 증상 → 병명·감염병 경고·기본 처치 추천 (증상만 전송, PII 미포함)
  async function runAi() {
    if (!aiConfigured()) {
      setAiErr('')
      setAiSettingsOpen(true)
      return
    }
    setAiErr('')
    setAiBusy(true)
    try {
      const syms = visit.symptomTileIds.map((id) => tileById(id)?.label).filter(Boolean) as string[]
      const r = await aiTriage(syms, visit.grade, visit.sex, memo)
      if (r.diseases.length) {
        setDiseases(r.diseases.map((d, i) => ({ name: d.name, category: d.category, isPrimary: i === 0 })))
      }
      setAiAlert(r.infectionAlert)
      setAiTreats(r.treatments)
    } catch (e) {
      setAiErr(e instanceof Error ? e.message : String(e))
    } finally {
      setAiBusy(false)
    }
  }
  // AI가 추천한 처치를 선택 → 반영
  function applyAiTreat(t: string) {
    if (!treatments.includes(t)) setTreatments((p) => [...p, t])
    setAiTreats((p) => p.filter((x) => x !== t))
    if (!treatOrder.includes(t)) {
      const next = [...treatOrder]
      const etc = next.indexOf('기타')
      if (etc >= 0) next.splice(etc, 0, t)
      else next.push(t)
      setTreatOrder(next)
      saveTreatments(next)
    }
  }
  // 기타란 Enter → 직접 입력 내용을 처치로 반영
  function addMemoAsTreat() {
    const t = memo.trim()
    if (!t) return
    if (blockPii(t)) return // 기타 입력은 클라우드로 감 — 개인정보 차단
    if (!treatments.includes(t)) setTreatments((p) => [...p, t])
    setMemo('')
  }

  // 활력징후 — 값은 visit.vitals에 구조화해 저장하고, 보건일지·엑셀이 그대로 읽도록
  //  처치 목록에는 "활력징후 체온 37.5℃ · 혈압 120/80mmHg …" 한 줄 요약을 함께 넣는다.
  const TEMP_LABEL = '체온 측정' // 옛 기록 호환(처치 목록에 남아 있을 수 있다)
  function applyVitals(v: Vitals | null) {
    setVitals(v)
    const summary = vitalsSummary(v)
    setTreatments((p) => {
      const rest = p.filter((x) => !x.startsWith(TEMP_LABEL) && !x.startsWith(VITALS_LABEL))
      return summary ? [...rest, summary] : rest
    })
    setVitalsOpen(false)
  }

  // 부위 있는 처치 — 인체도로 부위 선택. "지혈 (이마)" / "냉·온 찜질 (오른무릎)" 형태로 저장(A안).
  //  목록은 편집 가능(naum.treatsites): 보건교사가 처치 추가 시 "부위 선택 포함"을 켜면 등록된다.
  const isSiteTreat = (t: string) => siteTreats.includes(t)
  // 부위 선택형 설정/해제(지혈·밴드·소독은 본질상 부위 처치라 해제 불가로 잠근다).
  const LOCKED_SITE = ['지혈', '밴드·소독']
  function setTreatSite(t: string, on: boolean) {
    setSiteTreats((prev) => {
      const next = on ? Array.from(new Set([...prev, t])) : prev.filter((x) => x !== t)
      saveSiteTreats(next)
      return next
    })
  }
  const hasKind = (kind: string) => treatments.some((x) => x === kind || x.startsWith(`${kind} (`))
  const sitesOf = (kind: string) =>
    treatments.filter((x) => x.startsWith(`${kind} (`)).map((x) => x.slice(kind.length + 2, -1))
  function applyBodyMap(kind: string, parts: string[]) {
    setTreatments((p) => {
      const rest = p.filter((x) => x !== kind && !x.startsWith(`${kind} (`))
      return parts.length ? [...rest, ...parts.map((pp) => `${kind} (${pp})`)] : [...rest, kind]
    })
    setBodyMapKind(null)
  }
  function removeBodyMap(kind: string) {
    setTreatments((p) => p.filter((x) => x !== kind && !x.startsWith(`${kind} (`)))
    setBodyMapKind(null)
  }

  // 투약(의약품)·위생용품·비품 — 팝업에서 항목 선택. "투약 (타이레놀, 지사제)"처럼 저장(부위 처치와 동일 파싱).
  const MED_LABEL = '투약'
  const SUPPLY_LABEL = '위생용품·비품'
  const isMedTreat = (t: string) => t === MED_LABEL
  const isSupplyTreat = (t: string) => t === SUPPLY_LABEL
  function applyPick(kind: string, items: string[]) {
    setTreatments((p) => {
      const rest = p.filter((x) => x !== kind && !x.startsWith(`${kind} (`))
      return items.length ? [...rest, ...items.map((m) => `${kind} (${m})`)] : [...rest, kind]
    })
  }
  function removePick(kind: string) {
    setTreatments((p) => p.filter((x) => x !== kind && !x.startsWith(`${kind} (`)))
  }

  // 기타·직접 입력으로 저장된 처치 — 칩 격자에 없는 자유 텍스트 항목도 화면에 보이게.
  //  (사후 보완에서 저장 내용이 안 보여 같은 내용을 다시 입력하게 되는 문제 방지)
  const extraTreats = treatments.filter(
    (x) => !treatOrder.includes(x) && !treatOrder.some((t) => x.startsWith(`${t} (`)) && !x.startsWith(TEMP_LABEL),
  )

  // 학생이 키오스크에서 잘못 고른 증상 정정 — 즉시 저장(보건일지·통계에 반영).
  function setSymptoms(ids: string[]) {
    updateVisit(visit.id, { symptomTileIds: ids })
  }

  // 입실(접수)·퇴실 시각 수정 — 바빠서 당일 입력을 못 한 방문을 실제 시각으로 기록.
  const toLocalInput = (ts: number) => {
    const d = new Date(ts)
    const z = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`
  }
  function openTimeEdit() {
    setTimeIn(toLocalInput(visit.createdAt))
    setTimeOut(visit.treatedAt ? toLocalInput(visit.treatedAt) : '')
    setTimeOpen(true)
  }
  function saveTimes() {
    const c = new Date(timeIn).getTime()
    if (!Number.isFinite(c)) { alert('입실 시각이 올바르지 않습니다.'); return }
    const patch: Partial<Visit> = { createdAt: c }
    if (timeOut) {
      const o = new Date(timeOut).getTime()
      if (!Number.isFinite(o)) { alert('퇴실 시각이 올바르지 않습니다.'); return }
      if (o < c) { alert('퇴실 시각이 입실 시각보다 빠릅니다.'); return }
      patch.treatedAt = o
    }
    updateVisit(visit.id, patch)
    setTimeOpen(false)
    alert('시각을 수정했습니다. 보건일지·통계는 입실(접수) 날짜 기준으로 반영됩니다.')
  }

  // 병원 이송·귀가 인계서 — 병원/보호자에게 전달할 처치 확인서를 브라우저 인쇄(종이 또는 PDF 저장).
  //  개인정보는 로컬(이 기기)에서만 조합되어 인쇄 — 클라우드를 거치지 않음.
  function printHandoff() {
    const sch = getSchool()
    const tel = busanSchools.find((b) => b.id === sch.id)?.tel ?? ''
    const sym = visit.symptomTileIds.map((t) => tileById(t)?.label).filter(Boolean).join(', ')
    const dzList = diseases.filter((d) => d.name.trim())
    const dz = dzList.map((d) => (d.isPrimary ? `${d.name}(주)` : d.name)).join(', ') || '미확정'
    const tr = treatments.length ? treatments.join(', ') : '—'
    const fmt = (ts?: number) =>
      ts ? new Date(ts).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
    const memoText = memo.trim()
    const esc =
      outcome === '병원 이송'
        ? `<tr><th>이송 방법</th><td>${transport}${escort.length ? ` · 동행: ${escort.join(', ')}` : ''}</td></tr>`
        : ''
    const esc2 = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>보건실 처치 확인서</title>
<style>
  body { font-family: '맑은 고딕', sans-serif; margin: 28px; color: #1c1c1a; }
  h1 { font-size: 20px; text-align: center; margin: 0 0 4px; }
  .sub { text-align: center; color: #666; font-size: 12px; margin-bottom: 18px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border: 1px solid #999; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { width: 110px; background: #f2f0ea; font-weight: 700; white-space: nowrap; }
  .sign { margin-top: 26px; font-size: 13px; display: flex; justify-content: space-between; align-items: flex-end; }
  .foot { margin-top: 14px; font-size: 11px; color: #777; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px;
    margin: -10px 0 14px; padding: 9px 12px; border-radius: 8px; background: #eef4ff; font-size: 12px; color: #34549c; }
  .toolbar button { padding: 7px 18px; border: 0; border-radius: 7px; background: #2c5cc5; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; }
  #doc:focus { outline: none; }
  @media print { body { margin: 12mm; } .toolbar { display: none; } }
</style></head><body>
<div class="toolbar no-print">
  <span>✏️ 내용을 클릭해 인쇄 전에 자유롭게 수정할 수 있습니다 — 수정은 인쇄물에만 반영되고 기록(보건일지)에는 남지 않아요.</span>
  <button onclick="window.print()">인쇄</button>
</div>
<div id="doc" contenteditable="true" spellcheck="false">
<h1>보건실 처치 확인서</h1>
<div class="sub">${esc2(sch.name)} 보건실 · 발행 ${new Date().toLocaleString('ko-KR')}</div>
<table>
  <tr><th>${visit.isStaff ? '교직원' : '학생'}</th><td>${esc2(student ? (visit.isStaff ? student.name : `${student.name} (${classLabel(student)} · ${student.number}번 · ${student.sex})`) : `${visit.grade}학년 · ${visit.sex}`)}</td></tr>
  <tr><th>호소 증상</th><td>${esc2(sym || '—')}</td></tr>
  ${vitalsSummary(vitals) ? `<tr><th>활력징후</th><td>${esc2(vitalsSummary(vitals)!.replace(/^활력징후 /, ''))}</td></tr>` : ''}
  <tr><th>추정 병명</th><td>${esc2(dz)}</td></tr>
  <tr><th>처치 내역</th><td>${esc2(tr)}</td></tr>
  ${memoText ? `<tr><th>특이사항</th><td>${esc2(memoText)}</td></tr>` : ''}
  <tr><th>조치 결과</th><td><b>${esc2(outcome)}</b></td></tr>
  ${esc}
  <tr><th>입실(접수) 시각</th><td>${fmt(visit.createdAt)}</td></tr>
  <tr><th>퇴실(처치) 시각</th><td>${fmt(visit.treatedAt ?? Date.now())}</td></tr>
  <tr><th>비고</th><td>&nbsp;</td></tr>
</table>
<div class="sign">
  <span>${esc2(sch.name)}${tel ? ` · ☎ ${esc2(tel)}` : ''}</span>
  <span>보건교사: ______________ (서명)</span>
</div>
<div class="foot">본 확인서는 학교 보건실의 응급처치 기록으로, 진단서가 아닙니다. 정확한 진단은 의료기관의 진료에 따릅니다.</div>
</div>
</body></html>`
    const w = window.open('', '_blank', 'width=780,height=920')
    if (!w) { alert('팝업이 차단되어 인계서를 열 수 없습니다. 브라우저 팝업 허용 후 다시 시도하세요.'); return }
    w.document.write(html)
    w.document.close()
  }

  function buildPatch(): Partial<Visit> {
    const memoText = memo.trim()
    // 직접 입력(기타) 내용도 처치에 포함해 저장
    const allTreatments = memoText ? [...treatments.filter((t) => t !== memoText), memoText] : treatments
    return {
      diseases: diseases.filter((d) => d.name.trim()),
      vitals: vitals ?? undefined,
      treatments: allTreatments,
      outcome,
      escort: outcome === '병원 이송' ? escort : undefined,
      transport: outcome === '병원 이송' ? transport : undefined,
      guardianHandoff: outcome === '귀가' ? handoff : undefined,
      // 관찰이면 종료 예정 시각, 아니면 해제
      observeUntil: outcome === '관찰' ? Date.now() + observeMinutes * 60000 : undefined,
    }
  }

  // 결과 선택 — 관찰이면 시간 선택 모달을 띄운다.
  function pickOutcome(o: Outcome) {
    setOutcome(o)
    if (o === '관찰') setObserveOpen(true)
  }

  function complete() {
    if (blockPii(memo)) return // 기타란에 남은 내용도 완료 시 처치로 저장됨 — 개인정보 차단
    completeVisit(visit.id, buildPatch())
    onDone(visit.id, false)
  }
  function saveFollowUp() {
    if (blockPii(memo)) return
    updateVisit(visit.id, buildPatch())
    onDone(visit.id, true)
  }

  const plainOutcome = outcome === '교실 복귀' || outcome === '관찰'

  return (
    <div className="card treat-panel">
      <div className="row between" style={{ marginBottom: 12 }}>
        <div className="row" style={{ gap: 12 }}>
          <span className="avatar">{student?.name[0] ?? '?'}</span>
          <div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>
              {student ? (
                <button
                  type="button"
                  className="name-link"
                  title="전체 방문 기록 보기"
                  onClick={() => setHistoryOpen(true)}
                  style={{
                    background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit',
                    cursor: 'pointer', textDecoration: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: 3,
                  }}
                >
                  {student.name}
                  <i className="ti ti-history" style={{ fontSize: 15, marginLeft: 4, verticalAlign: -1, color: 'var(--text-2)' }} aria-hidden="true" />
                </button>
              ) : '학생'}{' '}
              <span style={{ fontSize: 14, color: 'var(--text-2)', fontWeight: 400 }}>
                · {visit.isStaff
                  ? `교직원${staffRole ? ` · ${staffRole}` : ''}${student?.sex ? ` · ${student.sex}` : ''}`
                  : student ? `${classLabel(student)} · ${student.sex}` : `${visit.grade}학년 · ${visit.sex}`}
              </span>
              {!visit.isStaff && student?.care && (
                <span className="pill danger" style={{ marginLeft: 8, verticalAlign: 2 }} title="요보호 학생">
                  <i className="ti ti-shield-heart" aria-hidden="true" /> 요보호 · {student.care}
                </span>
              )}
            </div>
            <div className="student-meta">
              <span className="sm-item">
                <i className="ti ti-history" aria-hidden="true" /> 최근 방문: {recentVisit ?? '없음'}
              </span>
              {phone && (
                <a className="sm-item sm-tel" href={`tel:${phone}`}>
                  <i className="ti ti-phone" aria-hidden="true" /> {visit.isStaff ? '연락처' : '학부모'} {phone}
                </a>
              )}
              {teacher && (
                teacher.phone ? (
                  <a className="sm-item sm-tel" href={`tel:${teacher.phone}`}>
                    <i className="ti ti-user-check" aria-hidden="true" /> 담임 {teacher.name} {teacher.phone}
                  </a>
                ) : (
                  <span className="sm-item">
                    <i className="ti ti-user-check" aria-hidden="true" /> 담임 {teacher.name}
                  </span>
                )
              )}
            </div>
          </div>
        </div>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <button
            className="btn ghost small"
            title="이 방문의 처치 확인서를 인쇄합니다 (종이 또는 PDF 저장)"
            onClick={printHandoff}
          >
            <i className="ti ti-printer" aria-hidden="true" /> 기록 출력
          </button>
          {isDone ? (
            <button className="pill success pill-btn" title="눌러서 입실·퇴실 시각 수정" onClick={openTimeEdit}>
              <i className="ti ti-check" aria-hidden="true" /> 입실 {fmtTime(visit.createdAt)} → 퇴실{' '}
              {visit.treatedAt ? fmtTime(visit.treatedAt) : '—'}
              <i className="ti ti-pencil" aria-hidden="true" style={{ marginLeft: 4, opacity: 0.7 }} />
            </button>
          ) : (
            <button className="pill info pill-btn" title="눌러서 접수(입실) 시각 수정" onClick={openTimeEdit}>
              <i className="ti ti-clock" aria-hidden="true" /> 접수 {fmtTime(visit.createdAt)}
              <i className="ti ti-pencil" aria-hidden="true" style={{ marginLeft: 4, opacity: 0.7 }} />
            </button>
          )}
          {!isDone && (
            <button
              className="btn ghost small"
              title="삭제 (학생이 교실로 간 경우 등)"
              onClick={() => {
                if (confirm(`${student?.name ?? '이'} 학생 방문을 삭제할까요?`)) {
                  deleteVisit(visit.id)
                  onDone(visit.id, false)
                }
              }}
            >
              <i className="ti ti-trash" aria-hidden="true" /> 삭제
            </button>
          )}
        </div>
      </div>

      {timeOpen && (
        <div className="time-edit">
          <label className="login-field">
            입실(접수) 시각
            <input type="datetime-local" value={timeIn} onChange={(e) => setTimeIn(e.target.value)} />
          </label>
          <label className="login-field">
            퇴실(종료) 시각 <span className="muted-inline">· 비우면 미기록</span>
            <input type="datetime-local" value={timeOut} onChange={(e) => setTimeOut(e.target.value)} />
          </label>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn small" onClick={saveTimes}>
              <i className="ti ti-check" aria-hidden="true" /> 시각 저장
            </button>
            <button className="btn ghost small" onClick={() => setTimeOpen(false)}>취소</button>
          </div>
          <p className="muted" style={{ fontSize: 11, margin: '2px 0 0', lineHeight: 1.5, width: '100%' }}>
            바빠서 당일 입력을 못 한 방문을 실제 시각으로 고칠 수 있어요. 보건일지·통계는 <b>입실(접수) 날짜</b>
            기준이라, 날짜를 바꾸면 그날 일지로 옮겨집니다.
          </p>
        </div>
      )}

      {isDone && (
        <div className="followup-banner">
          <i className="ti ti-info-circle" aria-hidden="true" /> <strong>{visit.outcome ?? '교실 복귀'}</strong>로 종료됨 · 사후 처치를 추가·수정할 수 있어요.
        </div>
      )}

      {/* 학생이 키오스크에서 잘못 고른 증상 정정 — 칩을 누르면 제거, "증상 수정"으로 추가.
          변경은 즉시 저장되어 보건일지·통계에 반영된다(현장 요청). */}
      <div className="chips" style={{ marginBottom: 12 }}>
        {visit.symptomTileIds.map((tid) => {
          const t = tileById(tid)
          return (
            <button
              key={tid}
              className="chip plain sym-chip"
              title="눌러서 이 증상 제거"
              onClick={() => setSymptoms(visit.symptomTileIds.filter((x) => x !== tid))}
            >
              <i className={`ti ${t?.icon ?? 'ti-medical-cross'}`} aria-hidden="true" /> {t?.label ?? tid}
              <i className="ti ti-x sym-x" aria-hidden="true" />
            </button>
          )
        })}
        <button className={`chip ${symOpen ? 'on' : ''}`} onClick={() => setSymOpen((v) => !v)} title="증상 추가·수정">
          <i className={`ti ${symOpen ? 'ti-chevron-up' : 'ti-plus'}`} aria-hidden="true" />
          증상 {visit.symptomTileIds.length ? '수정' : '추가'}
        </button>
      </div>
      {symOpen && (
        <div className="sym-picker">
          {symptomTiles.map((t) => {
            const on = visit.symptomTileIds.includes(t.id)
            return (
              <button
                key={t.id}
                className={`chip ${on ? 'on' : ''}`}
                onClick={() =>
                  setSymptoms(on ? visit.symptomTileIds.filter((x) => x !== t.id) : [...visit.symptomTileIds, t.id])
                }
              >
                {on && <i className="ti ti-check" aria-hidden="true" />}
                <i className={`ti ${t.icon}`} aria-hidden="true" /> {t.label}
              </button>
            )
          })}
        </div>
      )}

      <div className="row between" style={{ marginBottom: 10 }}>
        <div className="sec-label">
          병명 확정 <span className="muted-inline">· 계통 자동 분류 · 추천(확인 필요)</span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn small" onClick={runAi} disabled={aiBusy} title="증상으로 병명·처치 AI 추천">
            <i className={`ti ${aiBusy ? 'ti-loader-2' : 'ti-robot'}`} aria-hidden="true" /> {aiBusy ? '분석 중…' : 'AI 추천'}
          </button>
          <button className="btn ghost small" onClick={() => setAiSettingsOpen(true)} title="AI 설정(키)">
            <i className="ti ti-settings" aria-hidden="true" />
          </button>
          <button className="btn ghost small" onClick={addDisease}>
            <i className="ti ti-plus" aria-hidden="true" /> 병명 추가
          </button>
        </div>
      </div>
      {aiErr && <div className="ai-err" style={{ marginBottom: 10 }}>{aiErr}</div>}
      {aiAlert && (
        <div className="infection-alert" style={{ marginBottom: 10 }}>
          <i className="ti ti-virus" aria-hidden="true" /> <b>감염병 의심</b> · {aiAlert}
        </div>
      )}
      <div className="disease-list" style={{ marginBottom: 12 }}>
        {diseases.length === 0 && <div className="col-empty">병명을 추가하세요.</div>}
        {diseases.map((d, i) => (
          <div key={i} className="disease-row">
            <button
              className={`star ${d.isPrimary ? 'on' : ''}`}
              title="주증상"
              onClick={() => setPrimary(i)}
            >
              <i className="ti ti-star" aria-hidden="true" />
            </button>
            <input
              className="d-name"
              value={d.name}
              placeholder="병명"
              onChange={(e) => patchDisease(i, { name: e.target.value })}
            />
            <span className="arrow">→</span>
            <select
              className="d-cat"
              value={d.category}
              onChange={(e) =>
                patchDisease(i, { category: e.target.value as Disease['category'] })
              }
            >
              {DISEASE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button className="x" onClick={() => removeDisease(i)} title="삭제">
              <i className="ti ti-x" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      <div className="sec-label row between" style={{ marginBottom: 10 }}>
        <span>처치 <span className="muted-inline">· 여러 개 선택 · 드래그로 순서 변경</span></span>
        <button
          type="button"
          className={`btn ghost small ${treatEdit ? 'active' : ''}`}
          onClick={() => setTreatEdit((v) => !v)}
          title="처치 칩을 추가·삭제(이 기기에 저장)"
        >
          <i className={`ti ${treatEdit ? 'ti-check' : 'ti-pencil'}`} aria-hidden="true" /> {treatEdit ? '편집 완료' : '목록 편집'}
        </button>
      </div>
      <div className="treat-grid">
        {treatOrder.map((t, i) => {
          const isTemp = t === VITALS_LABEL || t === TEMP_LABEL // 옛 이름도 같은 칩으로
          const isSite = isSiteTreat(t)
          const isMed = isMedTreat(t)
          const isSupply = isSupplyTreat(t)
          const isPick = isMed || isSupply
          const on = isTemp ? hasVitals(vitals) : (isSite || isPick) ? hasKind(t) : treatments.includes(t)
          // 체온=값, 지혈·밴드소독=부위, 투약=약, 위생용품·비품=물품 모달. 그 외=단순 토글. 칩에 값/부위/항목 표시.
          const onClick = isTemp
            ? () => setVitalsOpen(true)
            : isSite
              ? () => setBodyMapKind(t)
              : isMed
                ? () => setMedOpen(true)
                : isSupply
                  ? () => setSupplyOpen(true)
                  : () => toggleTreatment(t)
          const detailList = (isSite || isPick) ? sitesOf(t) : []
          const label =
            isTemp
              ? (vitalsSummary(vitals) ?? VITALS_LABEL)
              : (isSite || isPick) && detailList.length
                ? `${t} (${detailList.join(', ')})`
                : t
          // 편집 모드: 칩을 누르면 선택/모달 대신 삭제(✕)만. 드래그 정렬은 그대로.
          if (treatEdit) {
            return (
              <span
                key={t}
                className={`chip drag treat-del ${dragIdx === i ? 'dragging' : ''}`}
                draggable
                onDragStart={() => setDragIdx(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => moveTreat(i)}
                onDragEnd={() => setDragIdx(null)}
                title="드래그로 순서 변경 · ✕ 눌러 목록에서 삭제"
              >
                <i className="ti ti-grip-vertical grip" aria-hidden="true" />
                {label}
                <button
                  type="button"
                  className="treat-x"
                  aria-label={`${t} 삭제`}
                  title="이 처치를 목록에서 삭제"
                  onClick={() => {
                    if (confirm(`'${t}'을(를) 처치 목록에서 삭제할까요?`)) deleteTreat(t)
                  }}
                >
                  <i className="ti ti-x" aria-hidden="true" />
                </button>
              </span>
            )
          }
          return (
            <button
              key={t}
              className={`chip drag ${on ? 'on' : ''} ${dragIdx === i ? 'dragging' : ''}`}
              onClick={onClick}
              draggable
              onDragStart={() => setDragIdx(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => moveTreat(i)}
              onDragEnd={() => setDragIdx(null)}
              title={isTemp ? '활력징후 입력 (체온·혈압·맥박·호흡수·산소포화도)' : isSite ? '처치 부위 선택' : isMed ? '투약할 약 선택' : isSupply ? '지급할 위생용품·비품 선택' : '드래그해서 순서 변경'}
            >
              <i className="ti ti-grip-vertical grip" aria-hidden="true" />
              {on && <i className="ti ti-check" aria-hidden="true" />} {label}
            </button>
          )
        })}
        <button className="chip add" onClick={() => setAddingTreat(true)}>
          <i className="ti ti-plus" aria-hidden="true" /> 추가
        </button>
      </div>
      {addingTreat && (
        <div className="treat-add">
          <div className="treat-add-row">
            <input
              autoFocus
              value={newTreat}
              placeholder="자주 쓰는 처치 이름 (예: 얼음팩, 냉·온 찜질, 압박붕대)"
              onChange={(e) => setNewTreat(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && confirmAddTreat()}
            />
            <button className="btn small" onClick={confirmAddTreat}>추가</button>
            <button className="btn ghost small" onClick={() => { setAddingTreat(false); setNewTreat(''); setAddSite(false) }}>취소</button>
          </div>
          <label className="row" style={{ gap: 7, marginTop: 8, fontSize: 13, color: 'var(--text-2)', cursor: 'pointer' }}>
            <input type="checkbox" checked={addSite} onChange={(e) => setAddSite(e.target.checked)} />
            <span>
              <i className="ti ti-body-scan" style={{ verticalAlign: -2 }} aria-hidden="true" /> 부위 선택(인체도) 포함
              <span className="muted-inline"> — 타박상·찜질처럼 “어디에” 처치했는지 기록</span>
            </span>
          </label>
        </div>
      )}
      {aiTreats.length > 0 && (
        <div className="ai-treats" style={{ marginBottom: 8 }}>
          <span className="muted-inline"><i className="ti ti-robot" aria-hidden="true" /> AI 추천 처치 — 누르면 반영</span>
          <div className="chips" style={{ marginTop: 6 }}>
            {aiTreats.map((t) => (
              <button key={t} className="chip" onClick={() => applyAiTreat(t)}>
                <i className="ti ti-plus" aria-hidden="true" /> {t}
              </button>
            ))}
          </div>
        </div>
      )}
      <input
        className="memo"
        value={memo}
        placeholder="기타 — 추가 처치·특이사항 직접 입력 후 Enter (예: 구토 없음, 아침 식사 함)"
        onChange={(e) => setMemo(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && addMemoAsTreat()}
        style={{ marginBottom: extraTreats.length ? 8 : 12 }}
      />
      {extraTreats.length > 0 && (
        <div className="ai-treats" style={{ marginBottom: 12 }}>
          <span className="muted-inline">
            <i className="ti ti-pencil" aria-hidden="true" /> 기타·직접 입력 저장 내용 — 누르면 삭제
          </span>
          <div className="chips" style={{ marginTop: 6 }}>
            {extraTreats.map((t) => (
              <button
                key={t}
                className="chip on"
                onClick={() => setTreatments((p) => p.filter((x) => x !== t))}
                title="이 항목을 기록에서 제거"
              >
                {t} <i className="ti ti-x" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sec-label" style={{ marginBottom: 10 }}>
        결과 <span className="muted-inline">· 기본 교실 복귀 (안 누르면 자동)</span>
      </div>
      <div className="outcome-grid" style={{ marginBottom: outcome === '관찰' ? 10 : plainOutcome ? 24 : 12 }}>
        {OUTCOMES.map((o) => (
          <button
            key={o}
            className={`outcome ${outcome === o ? 'on' : ''} ${
              o === '병원 이송' && outcome === o ? 'danger' : ''
            }`}
            onClick={() => pickOutcome(o)}
          >
            {o}
          </button>
        ))}
      </div>

      {outcome === '관찰' && (
        <div className="observe-line" style={{ marginBottom: 16 }}>
          <i className="ti ti-eye" aria-hidden="true" /> 보건실 관찰 <b>{observeMinutes}분</b>
          <span className="muted-inline"> · 종료 {new Date(Date.now() + observeMinutes * 60000).toTimeString().slice(0, 5)}</span>
          <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => setObserveOpen(true)}>변경</button>
        </div>
      )}

      {outcome === '귀가' && (
        <div className="row between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <label className="handoff" style={{ marginBottom: 0 }}>
            <input type="checkbox" checked={handoff} onChange={(e) => setHandoff(e.target.checked)} />
            보호자 연락·인계 확인
          </label>
          <button className="btn small" onClick={printHandoff} title="보호자·병원 전달용 처치 확인서 인쇄(PDF 저장 가능)">
            <i className="ti ti-printer" aria-hidden="true" /> 인계서 출력
          </button>
        </div>
      )}

      {outcome === '병원 이송' && (
        <div className="escalate" style={{ marginBottom: 12 }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="esc-title">
              <i className="ti ti-ambulance" aria-hidden="true" /> 병원 이송 — 동행자와 방법을 확인하세요
            </div>
            <button className="btn small" onClick={printHandoff} title="병원 전달용 처치 확인서 인쇄(PDF 저장 가능)">
              <i className="ti ti-printer" aria-hidden="true" /> 인계서 출력
            </button>
          </div>
          <div className="esc-sub">동행자 (여러 명 선택)</div>
          <div className="chips" style={{ marginBottom: 12 }}>
            {ESCORTS.map((e) => {
              const on = escort.includes(e)
              return (
                <button key={e} className={`chip danger ${on ? 'on' : ''}`} onClick={() => toggleEscort(e)}>
                  {on && <i className="ti ti-check" aria-hidden="true" />} {e}
                </button>
              )
            })}
          </div>
          <div className="esc-sub">이송 방법</div>
          <div className="chips">
            {(['자가', '119'] as const).map((m) => (
              <button key={m} className={`chip danger ${transport === m ? 'on' : ''}`} onClick={() => setTransport(m)}>
                {transport === m && <i className="ti ti-check" aria-hidden="true" />} {m}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="row between" style={{ paddingTop: 12, borderTop: '0.5px solid var(--border)' }}>
        <span className="muted" style={{ fontSize: 13 }}>
          <i className="ti ti-clock" style={{ verticalAlign: -2 }} aria-hidden="true" />{' '}
          {isDone ? '종료 상태 유지 · 변경분만 저장' : '시각 자동 기록 · 완료 시 담임·학부모 알림'}
        </span>
        {isDone ? (
          <button className="btn complete" onClick={saveFollowUp}>
            <i className="ti ti-device-floppy" aria-hidden="true" /> 사후 보완 저장
          </button>
        ) : (
          <button className="btn complete" onClick={complete}>
            <i className="ti ti-check" aria-hidden="true" /> <span>처치 완료 →<br />다음 학생</span>
          </button>
        )}
      </div>
      {aiSettingsOpen && <AiSettingsModal onClose={() => setAiSettingsOpen(false)} />}
      {historyOpen && (
        <VisitHistoryModal
          name={student?.name ?? '학생'}
          entries={history}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {vitalsOpen && (
        <VitalsModal
          initial={vitals}
          ctx={{ grade: visit.grade, sex: visit.sex, isStaff: visit.isStaff }}
          onConfirm={applyVitals}
          onClose={() => setVitalsOpen(false)}
          onEditItems={() => { setVitalsOpen(false); setVitalsEditOpen(true) }}
        />
      )}
      {vitalsEditOpen && <VitalsEditModal onClose={() => setVitalsEditOpen(false)} />}
      {observeOpen && (
        <ObservePickerModal
          initialMin={observeMinutes}
          onConfirm={(m) => { setObserveMinutes(m); setObserveOpen(false) }}
          onClose={() => setObserveOpen(false)}
        />
      )}
      {bodyMapKind && (
        <BodyMapModal
          kind={bodyMapKind}
          initialParts={sitesOf(bodyMapKind)}
          onConfirm={(parts) => applyBodyMap(bodyMapKind, parts)}
          onRemove={() => removeBodyMap(bodyMapKind)}
          onUnsetSite={
            LOCKED_SITE.includes(bodyMapKind)
              ? undefined
              : () => {
                  const k = bodyMapKind
                  setTreatSite(k, false) // 부위 선택형 해제 → 단순 토글 칩으로
                  // 기존 "k (부위)" 항목은 부위 없는 단일 처치 k로 정리
                  setTreatments((p) => {
                    const had = p.some((x) => x === k || x.startsWith(`${k} (`))
                    const rest = p.filter((x) => x !== k && !x.startsWith(`${k} (`))
                    return had ? [...rest, k] : rest
                  })
                  setBodyMapKind(null)
                }
          }
          onClose={() => setBodyMapKind(null)}
        />
      )}
      {medOpen && (
        <ItemPickerModal
          title="투약 — 약 선택"
          icon="ti-pill"
          hint="투약한 약을 모두 누르세요. 목록은 아래 목록 편집에서 추가·삭제할 수 있습니다(이 기기에 저장)."
          addPlaceholder="약 이름 추가 (예: 파스, 소독약)"
          removeLabel="투약 해제"
          initial={sitesOf(MED_LABEL)}
          load={loadMeds}
          save={saveMeds}
          onConfirm={(items) => { applyPick(MED_LABEL, items); setMedOpen(false) }}
          onRemove={() => { removePick(MED_LABEL); setMedOpen(false) }}
          onClose={() => setMedOpen(false)}
        />
      )}
      {supplyOpen && (
        <ItemPickerModal
          title="위생용품·비품 지급"
          icon="ti-first-aid-kit"
          hint="지급한 위생용품·비품을 모두 누르세요(의약품 아님). 목록은 아래 목록 편집에서 추가·삭제할 수 있습니다."
          addPlaceholder="물품 이름 추가 (예: 붕대, 반창고)"
          removeLabel="지급 해제"
          initial={sitesOf(SUPPLY_LABEL)}
          load={loadSupplies}
          save={saveSupplies}
          onConfirm={(items) => { applyPick(SUPPLY_LABEL, items); setSupplyOpen(false) }}
          onRemove={() => { removePick(SUPPLY_LABEL); setSupplyOpen(false) }}
          onClose={() => setSupplyOpen(false)}
        />
      )}
    </div>
  )
}
