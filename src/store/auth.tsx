// 역할 로그인 — 두 가지 모드:
//  · demo(로컬/연수): 역할 4탭 + PIN 1234. 세션은 localStorage.
//  · supabase(클라우드): 이메일+비밀번호(Supabase Auth) 단일 폼. 역할/소속은 profiles 테이블에서.
//    (향후 휴대폰 OTP 전환 시 loginPassword → signInWithOtp 로만 교체하면 됨.)
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { SCHOOL } from '../data/location'
import { students } from '../data/mock'
import { supabase, SUPABASE_ENABLED } from '../data/supabaseClient'
import { verifyLoginToken, serverSignupNurse, serverSignupTeacher } from '../data/tokenApi'
import { setTokenAuth, clearKeyCache } from '../data/schoolCrypto'
import { setSchool, schoolNameById, schoolId } from '../data/school'
import { detachRemotePush } from '../push'

export { SUPABASE_ENABLED }

export type Role = 'nurse' | 'edu' | 'teacher' | 'parent'
export interface Session {
  role: Role
  name: string
  org: string // 학교명 또는 교육청
  schoolId?: string // 멀티테넌트 학교 id(busanSchools 'b###' / 'demo'). edu는 없음(전 학교).
  grade?: number // 교사: 담당 학년
  classNo?: number // 교사: 담당 반
  childId?: string // 학부모: 자녀 학생 id
  childName?: string // 학부모: 자녀 이름
}

const LS_KEY = 'naum.session'
// 오프라인 세션 캐시(supabase 모드) — 인터넷 없이도 로그인 상태 유지(콘솔/키오스크 사용).
const LS_SESSION_CACHE = 'naum.session.cache'
function cacheSession(s: Session | null) {
  try {
    if (s) localStorage.setItem(LS_SESSION_CACHE, JSON.stringify(s))
    else localStorage.removeItem(LS_SESSION_CACHE)
  } catch {
    /* ignore */
  }
}
function loadCachedSession(): Session | null {
  try {
    const o = JSON.parse(localStorage.getItem(LS_SESSION_CACHE) || 'null')
    return o && o.role ? (o as Session) : null
  } catch {
    return null
  }
}

// 토큰 로그인 세션(교사·학부모, Supabase 계정 없이 로컬). 보건교사/교육청 세션과 상호배타.
const LS_TOKEN_SESSION = 'naum.tokensession'
function cacheTokenSession(s: Session | null) {
  try {
    if (s) localStorage.setItem(LS_TOKEN_SESSION, JSON.stringify(s))
    else localStorage.removeItem(LS_TOKEN_SESSION)
  } catch {
    /* ignore */
  }
}
function loadTokenSession(): Session | null {
  try {
    const o = JSON.parse(localStorage.getItem(LS_TOKEN_SESSION) || 'null')
    return o && o.role ? (o as Session) : null
  } catch {
    return null
  }
}

interface TokenPayload { r: 't' | 'p' | 'n'; g?: number; c?: number; sid?: string; n?: string; org?: string; sch?: string }

function load(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(LS_KEY) || 'null')
    return s && (s.role === 'nurse' || s.role === 'edu') ? s : null
  } catch {
    return null
  }
}

interface AuthCtx {
  session: Session | null
  authMode: 'supabase' | 'demo'
  authLoading: boolean // supabase 모드: 최초 세션 복원 중이면 true(보호 라우트가 튕기지 않게)
  // 클라우드(supabase) 모드 — 이메일+비밀번호. 역할/소속은 profiles에서 로드.
  loginPassword: (email: string, password: string) => Promise<string | null>
  // 교사·학부모 — 보건교사가 발급한 토큰 + 학반/자녀 정보로 매칭(Supabase 계정 불필요).
  loginToken: (
    token: string,
    info: { grade?: number; classNo?: number; childName?: string; name?: string },
  ) => Promise<string | null>
  // 보건교사 최초 회원가입 — 교육청이 발급한 가입 토큰 + 이메일/비밀번호 등록.
  signupNurse: (
    token: string,
    info: { name: string; email: string; password: string },
  ) => Promise<string | null>
  // 담임교사 가입 — 보건교사가 발급한 담임 토큰 + 비밀번호(이메일 없이 학반 합성 계정).
  signupTeacher: (token: string, info: { name: string; password: string }) => Promise<string | null>
  // 데모(로컬) 모드 — 역할별 PIN 1234.
  loginNurse: (name: string, pin: string) => string | null
  loginEdu: (id: string, pw: string) => string | null
  loginTeacher: (name: string, grade: number, classNo: number, pin: string) => string | null
  loginParent: (childName: string, pin: string) => string | null
  logout: () => void
}

/** profiles 행 → Session 매핑(supabase 모드). 학교 소속 역할이면 이 기기의 학교도 바인딩. */
async function loadProfileSession(userId: string): Promise<Session | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('profiles')
    .select('role,name,org,school_id,grade,class_no,child_id,child_name')
    .eq('id', userId)
    .single()
  if (error || !data) return null
  const r = data as {
    role: Role; name: string; org: string; school_id: string | null
    grade: number | null; class_no: number | null; child_id: string | null; child_name: string | null
  }
  const sch = r.school_id || undefined
  // 보건교사·담임 로그인 = 이 기기를 해당 학교에 바인딩(키오스크·키캐시·relay 스코프의 기준).
  //  edu는 전 학교 조회 역할이라 기기 학교를 바꾸지 않는다.
  if (sch && r.role !== 'edu') setSchool({ id: sch, name: r.org || schoolNameById(sch) })
  return {
    role: r.role,
    name: r.name,
    org: r.org,
    schoolId: sch,
    grade: r.grade ?? undefined,
    classNo: r.class_no ?? undefined,
    childId: r.child_id ?? undefined,
    childName: r.child_name ?? undefined,
  }
}

// 콜드 부팅 직후 등 네트워크가 덜 올라온 상태의 "일시적(재시도 가능)" 오류인지 — 진짜 비번/계정 오류와 구분.
//  Supabase 네트워크 실패는 AuthRetryableFetchError(status 0)로 오고, 잘못된 비번은 status 400이다.
function isTransientAuthError(e: unknown): boolean {
  const x = e as { name?: string; status?: number; message?: string } | null
  if (!x) return false
  if (x.name === 'AuthRetryableFetchError') return true
  if (typeof x.status === 'number' && (x.status === 0 || x.status === 429 || x.status >= 500)) return true
  return /fetch|network|timeout|load failed|failed to fetch/i.test(x.message || '')
}

const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  // supabase 모드는 Supabase가 세션을 관리(아래 useEffect에서 하이드레이트), 데모는 localStorage.
  const [session, setSession] = useState<Session | null>(() => (SUPABASE_ENABLED ? null : load()))
  // supabase 모드: 최초 세션 복원 전까지 true(딥링크/새로고침 시 보호 라우트가 성급히 튕기는 것 방지).
  const [authLoading, setAuthLoading] = useState<boolean>(SUPABASE_ENABLED)

  const persist = (s: Session | null) => {
    setSession(s)
    try {
      if (s) localStorage.setItem(LS_KEY, JSON.stringify(s))
      else localStorage.removeItem(LS_KEY)
    } catch {
      /* ignore */
    }
  }

  // [supabase] 세션 복원 — 토큰 세션(교사/학부모) 우선, 없으면 Supabase 세션(보건교사/교육청).
  useEffect(() => {
    if (!SUPABASE_ENABLED || !supabase) return
    let ok = true
    const sb = supabase
    ;(async () => {
      // 로그인 상태 유지 OFF + 새 브라우저 세션 → 모두 만료(세션 한정 로그인)
      try {
        if (localStorage.getItem('naum.persistLogin') === '0' && !sessionStorage.getItem('naum.alive')) {
          cacheTokenSession(null)
          cacheSession(null) // 로그인 유지 OFF면 오프라인 캐시도 비워 아래 캐시복원이 되살리지 않게
          await sb.auth.signOut()
        }
        sessionStorage.setItem('naum.alive', '1')
      } catch {
        /* ignore */
      }
      // 1) 토큰 세션(교사/학부모)
      const tok = loadTokenSession()
      if (tok) {
        if (ok) {
          setSession(tok)
          setAuthLoading(false)
        }
        return
      }
      // 2) Supabase 세션(보건교사/교육청)
      //  콜드 부팅 직후엔 access token이 만료돼 있고(밤새 종료) 네트워크가 아직 안 올라와
      //  getSession()의 토큰 갱신이 실패 → uid가 비어 올 수 있다. 이때 로그인 화면으로 튕기지 않도록
      //  오프라인 세션 캐시로 콘솔을 유지하고, 네트워크 복구 시 onAuthStateChange(TOKEN_REFRESHED)가 실세션으로 교체한다.
      const { data } = await sb.auth.getSession()
      const uid = data.session?.user.id
      let s = uid ? await loadProfileSession(uid) : null
      if (!s) s = loadCachedSession() // uid 없음(오프라인/만료 갱신 대기)도 캐시 복원 — 로그인 유지 OFF면 위에서 캐시를 비워 null
      if (ok) {
        setSession(s)
        if (s) cacheSession(s) // s가 null이면(캐시도 없음) 기존 캐시를 지우지 않는다
        setAuthLoading(false)
      }
    })()
    const { data: sub } = sb.auth.onAuthStateChange(async (event, sess) => {
      if (loadTokenSession()) return // 토큰 세션 중엔 Supabase 상태로 덮지 않음
      // 명시적 로그아웃/무효 토큰일 때만 세션·캐시 제거.
      if (event === 'SIGNED_OUT') {
        if (ok) {
          setSession(null)
          cacheSession(null)
          setAuthLoading(false)
        }
        return
      }
      if (sess?.user) {
        let s = await loadProfileSession(sess.user.id)
        if (!s) s = loadCachedSession()
        if (ok) {
          if (s) {
            setSession(s)
            cacheSession(s)
          }
          setAuthLoading(false)
        }
        return
      }
      // sess 없음이지만 로그아웃은 아님(오프라인 INITIAL_SESSION / 토큰 갱신 대기):
      //  오프라인 캐시가 있으면 콘솔 유지(로그인 화면으로 튕기지 않게), 없으면 로그인 화면.
      const cached = loadCachedSession()
      if (ok) {
        if (cached) setSession(cached)
        setAuthLoading(false)
      }
    })
    return () => {
      ok = false
      sub.subscription.unsubscribe()
    }
  }, [])

  const api = useMemo<AuthCtx>(
    () => ({
      session,
      authMode: SUPABASE_ENABLED ? 'supabase' : 'demo',
      authLoading,
      // [supabase] 이메일+비밀번호 로그인 → 세션은 onAuthStateChange가 profiles로 채움.
      loginPassword: async (email, password) => {
        if (!supabase) return '클라우드 인증이 설정되지 않았습니다.'
        if (!email.trim() || !password) return '이메일과 비밀번호를 입력하세요.'
        const prevSch = schoolId() // 로그인 전 이 기기의 학교(미바인딩=demo)
        const em = email.trim()
        // 콜드 부팅 직후엔 네트워크가 덜 올라와 첫 signIn이 일시적 fetch 오류로 실패할 수 있다
        //  (= 첫 클릭 '무반응', 재실행/재클릭하면 됨). 진짜 비번 오류가 아니라 일시 오류면 짧게 자동 재시도해
        //  사용자가 다시 누르지 않아도 첫 시도에 로그인되게 한다.
        let res = await supabase.auth.signInWithPassword({ email: em, password })
        for (let attempt = 1; attempt <= 3 && res.error && isTransientAuthError(res.error); attempt++) {
          await new Promise((r) => setTimeout(r, 500 * attempt)) // 0.5s → 1s → 1.5s
          res = await supabase.auth.signInWithPassword({ email: em, password })
        }
        if (res.error) {
          return isTransientAuthError(res.error)
            ? '네트워크 연결이 불안정합니다. 잠시 후 다시 시도해 주세요.'
            : '이메일 또는 비밀번호가 올바르지 않습니다.'
        }
        const { data } = res
        const s = data.user ? await loadProfileSession(data.user.id) : null
        if (!s) return '계정에 역할(프로필)이 설정되어 있지 않습니다. 관리자에게 문의하세요.'
        // 직원(보건교사/교육청) 로그인은 남아있던 교사/학부모 토큰 세션을 반드시 제거한다.
        //  (세션 복원·onAuthStateChange가 토큰 세션을 최우선으로 보므로, 안 지우면 새로고침 시
        //   옛 담임/학부모 세션이 이 로그인을 덮어써 역할이 뒤바뀐다.)
        cacheTokenSession(null)
        clearKeyCache() // 교사/학부모 토큰인증·스코프 키 캐시 제거(직원 세션과 섞이지 않게)
        setSession(s)
        cacheSession(s) // 오프라인 복원용
        // 학교가 바뀌었으면 새로고침 — 명부·학급(정적 모듈)이 이전 학교(또는 데모)로 초기화돼 있어 재초기화 필요.
        if (s.role !== 'edu' && s.schoolId && s.schoolId !== prevSch) window.location.reload()
        return null
      },
      // 교사·학부모 토큰 로그인 — 토큰 복호 + 입력 정보 매칭 → 로컬 세션.
      loginToken: async (token, info) => {
        const p = await verifyLoginToken<TokenPayload>(token)
        if (!p || (p.r !== 't' && p.r !== 'p')) return '토큰이 올바르지 않습니다. 보건교사에게 다시 받아주세요.'
        clearKeyCache() // 이전(직원/타학교) 키·토큰인증 잔재 제거 — 학교 간 키 혼입 방지
        setTokenAuth(token) // 서명 토큰이면 /api/keys 권한 증명용으로 저장
        // 토큰의 sch(발급 보건교사의 학교, 서버 스탬프)로 이 기기의 학교 바인딩. 구토큰은 demo.
        const sch = p.sch || 'demo'
        const schName = schoolNameById(sch)
        const schChanged = setSchool({ id: sch, name: schName })
        if (p.r === 't') {
          if (info.grade !== p.g || info.classNo !== p.c) return '학년·반이 토큰과 일치하지 않습니다.'
          const s: Session = {
            role: 'teacher',
            name: info.name?.trim() || `${p.g}-${p.c} 담임`,
            org: schName,
            schoolId: sch,
            grade: p.g,
            classNo: p.c,
          }
          cacheTokenSession(s)
          setSession(s)
          if (schChanged) window.location.reload() // 정적 명부 모듈 재초기화
          return null
        }
        const childName = (info.childName ?? '').trim()
        if (!p.sid || !childName || childName !== (p.n ?? '')) return '자녀 이름이 토큰과 일치하지 않습니다.'
        const s: Session = { role: 'parent', name: `${p.n} 보호자`, org: schName, schoolId: sch, childId: p.sid, childName: p.n }
        cacheTokenSession(s)
        setSession(s)
        if (schChanged) window.location.reload()
        return null
      },
      // 보건교사 회원가입 — 교육청 가입 토큰 검증 후 Supabase 계정 생성(role=nurse 프로필 자동).
      signupNurse: async (token, info) => {
        if (!supabase) return '클라우드 인증이 설정되지 않았습니다.'
        if (!info.email.trim() || !info.password) return '이메일과 비밀번호를 입력하세요.'
        if (info.password.length < 6) return '비밀번호는 6자 이상으로 설정하세요.'
        // 서버 서명 토큰이면 서버(service-role)가 검증+계정 생성 → 무단 자칭 가입 차단.
        const srv = await serverSignupNurse(token, info.email.trim(), info.password, info.name.trim())
        if (srv.ok) return null
        if (srv.error === 'exists') return '이미 가입된 이메일입니다. 기존 비밀번호로 로그인하세요.'
        if (srv.error === 'bad_token') return '가입 토큰이 올바르지 않습니다. 교육청에서 받은 토큰을 확인하세요.'
        if (!srv.fellBack) return srv.error === 'network' ? '네트워크 오류로 가입에 실패했습니다.' : `가입 실패: ${srv.error}`
        // 폴백(서버 미설정 or 레거시 토큰): 기존 클라이언트 검증 + signUp.
        const p = await verifyLoginToken<TokenPayload>(token)
        if (!p || p.r !== 'n') return '가입 토큰이 올바르지 않습니다. 교육청에서 받은 토큰을 확인하세요.'
        const { data, error } = await supabase.auth.signUp({
          email: info.email.trim(),
          password: info.password,
          options: { data: { role: 'nurse', name: info.name.trim() || '보건교사', org: p.org || SCHOOL.name } },
        })
        if (error) {
          return /registered|already/i.test(error.message)
            ? '이미 가입된 이메일입니다. 기존 비밀번호로 로그인하세요.'
            : `가입 실패: ${error.message}`
        }
        // Supabase: 이미 가입된 이메일이면 error 없이 identities=[] 로 응답(이메일 존재 노출 방지).
        //  → "가입 성공"으로 오해하지 않도록 명확히 안내(비밀번호는 바뀌지 않음).
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          return '이미 가입된 이메일입니다. 기존 비밀번호로 로그인하세요. (비밀번호 변경은 관리자/비밀번호 재설정으로)'
        }
        return null
      },
      // 담임교사 가입 — 보건교사가 발급한 담임 토큰 + 비밀번호. 서버가 학반 합성 계정 생성.
      signupTeacher: async (token, info) => {
        if (!supabase) return '클라우드 인증이 설정되지 않았습니다.'
        if (!info.password || info.password.length < 6) return '비밀번호는 6자 이상으로 설정하세요.'
        const srv = await serverSignupTeacher(token, info.password, info.name.trim())
        if (srv.ok) return null
        if (srv.error === 'exists') return '이미 가입된 반입니다. 학년·반 + 비밀번호로 로그인하세요.'
        if (srv.error === 'bad_token') return '담임 토큰이 올바르지 않습니다. 보건교사에게 받은 토큰을 확인하세요.'
        if (srv.error === 'not_configured') return '서버 인증이 아직 설정되지 않았습니다. 관리자에게 문의하세요.'
        return srv.error === 'network' ? '네트워크 오류로 가입에 실패했습니다.' : `가입 실패: ${srv.error}`
      },
      // 데모: PIN 1234
      loginNurse: (name, pin) => {
        if (!name.trim()) return '이름을 입력하세요.'
        if (pin !== '1234') return 'PIN이 올바르지 않습니다. (데모: 1234)'
        persist({ role: 'nurse', name: name.trim(), org: SCHOOL.name })
        return null
      },
      // 데모: edu / 1234
      loginEdu: (id, pw) => {
        const ok = (id === 'edu' || id === '교육청') && pw === '1234'
        if (!ok) return '아이디 또는 비밀번호가 올바르지 않습니다. (데모: edu / 1234)'
        persist({ role: 'edu', name: '교육청 담당자', org: '부산광역시교육청' })
        return null
      },
      // 교사(담임) — 데모 PIN 1234. 담당 학년·반의 학생 알림만 본다.
      loginTeacher: (name, grade, classNo, pin) => {
        if (!name.trim()) return '이름을 입력하세요.'
        if (pin !== '1234') return 'PIN이 올바르지 않습니다. (데모: 1234)'
        persist({ role: 'teacher', name: name.trim(), org: SCHOOL.name, grade, classNo })
        return null
      },
      // 학부모 — 자녀 이름으로 매칭(데모). 실제: 등록 토큰/휴대폰 OTP. 자녀 알림만 본다.
      loginParent: (childName, pin) => {
        const q = childName.trim()
        if (!q) return '자녀 이름을 입력하세요.'
        if (pin !== '1234') return '인증번호가 올바르지 않습니다. (데모: 1234)'
        const child = students.find((s) => s.name === q)
        if (!child) return '명부에서 해당 자녀를 찾지 못했습니다.'
        persist({ role: 'parent', name: `${child.name} 보호자`, org: SCHOOL.name, childId: child.id, childName: child.name })
        return null
      },
      logout: () => {
        clearKeyCache() // 스코프 키·토큰 캐시 제거
        if (SUPABASE_ENABLED && supabase) {
          const sb = supabase
          cacheTokenSession(null) // 교사/학부모 토큰 세션
          cacheSession(null)
          // 접수 푸시 서버 구독 해제(JWT가 필요하므로 signOut 전에) — 로그아웃한 기기로 푸시가 계속 가지 않게.
          void detachRemotePush().finally(() => void sb.auth.signOut())
          setSession(null)
        } else {
          persist(null)
        }
      },
    }),
    [session, authLoading],
  )

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>
}

export function useAuth(): AuthCtx {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
