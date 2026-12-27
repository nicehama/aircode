/**
 * 에러코드.zip — 사진 1장 AI 판독 API (Vercel Serverless Function)
 *
 * POST /api/photo-ai
 *   Authorization: Bearer <Supabase access token>
 *   Content-Type: application/json
 *   { "image": "data:image/jpeg;base64,...", "hint": "선택: 모델명·현장 메모" }
 *
 * 보안
 *  - GEMINI_API_KEY 는 서버 환경변수에서만 읽는다. 응답·로그·저장소에 절대 싣지 않는다.
 *  - Supabase 로그인 세션(/auth/v1/user)과 회원 정보(profiles 이름·전화번호)를 확인한 회원만 허용.
 *  - 이미지 MIME(jpeg/png/webp)·용량(3MB)을 제한한다.
 *  - 키 미연결(GEMINI_API_KEY 없음) 시 503 + 명확한 한국어 안내(클라이언트는 기존 도구로 폴백).
 *
 * 환경변수(Vercel Project Settings → Environment Variables)
 *   GEMINI_API_KEY   (필수) Google AI Studio Gemini API 키 — 서버 전용
 *   GEMINI_MODEL     (선택) 기본값 gemini-2.5-flash
 *   SUPABASE_URL     (선택) 기본값 내장 프로젝트 URL
 *   SUPABASE_ANON_KEY(선택) 기본값 내장 publishable key (공개용 키)
 */
'use strict';

const DEFAULT_SUPABASE_URL = 'https://wplvxblleiulpbqqwavo.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_ViwcLZattdra0GY-E6zEXA_Z74QPvHr';
const DEFAULT_MODEL = 'gemini-2.5-flash';
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;      // 디코딩 후 3MB
const MAX_BASE64_CHARS = 4 * 1024 * 1024;     // 요청 본문 폭주 방지
const MAX_HINT_CHARS = 200;
const GEMINI_TIMEOUT_MS = 24000;

let ENTRY_CACHE = null;

function loadEntries() {
  if (ENTRY_CACHE) return ENTRY_CACHE;
  try {
    // eslint-disable-next-line global-require
    const data = require('../app-aircon-prototype/aircon_codes.json');
    ENTRY_CACHE = Array.isArray(data && data.entries) ? data.entries : [];
  } catch (e) {
    try {
      // eslint-disable-next-line global-require
      const fs = require('fs');
      // eslint-disable-next-line global-require
      const path = require('path');
      const p = path.join(process.cwd(), 'app-aircon-prototype', 'aircon_codes.json');
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      ENTRY_CACHE = Array.isArray(data && data.entries) ? data.entries : [];
    } catch (e2) {
      ENTRY_CACHE = [];
    }
  }
  return ENTRY_CACHE;
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function fail(res, status, error, message, extra) {
  return send(res, status, Object.assign({ ok: false, error: error, message: message }, extra || {}));
}

function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string' && req.body.length) {
    try { return JSON.parse(req.body); } catch (e) { return null; }
  }
  return null;
}

function parseImageField(body) {
  const raw = body && typeof body.image === 'string' ? body.image : '';
  if (!raw) return { error: 'INVALID_IMAGE', message: '판독할 사진이 없습니다. 사진을 다시 찍거나 골라 주세요.' };
  if (raw.length > MAX_BASE64_CHARS) return { error: 'IMAGE_TOO_LARGE', message: '사진 용량이 너무 큽니다(3MB 이하). 조금 작게 찍거나 골라 주세요.' };
  let mime = '', b64 = '';
  const m = raw.match(/^data:([a-zA-Z0-9.+/-]+);base64,([\s\S]+)$/);
  if (m) {
    mime = m[1].toLowerCase();
    b64 = m[2].replace(/\s+/g, '');
  } else if (/^[A-Za-z0-9+/=\s]+$/.test(raw)) {
    mime = String((body && body.mimeType) || '').toLowerCase();
    b64 = raw.replace(/\s+/g, '');
  } else {
    return { error: 'INVALID_IMAGE', message: '사진 형식을 읽지 못했습니다. JPEG·PNG·WEBP 사진을 올려 주세요.' };
  }
  if (mime === 'image/jpg') mime = 'image/jpeg';
  if (!ALLOWED_MIME.has(mime)) {
    return { error: 'UNSUPPORTED_MEDIA_TYPE', message: '지원하지 않는 사진 형식입니다. JPEG·PNG·WEBP 사진을 올려 주세요.' };
  }
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    return { error: 'INVALID_IMAGE', message: '사진 데이터를 읽지 못했습니다. 사진을 다시 골라 주세요.' };
  }
  const bytes = Buffer.from(b64, 'base64');
  if (!bytes.length) return { error: 'INVALID_IMAGE', message: '빈 사진 파일입니다. 사진을 다시 골라 주세요.' };
  if (bytes.length > MAX_IMAGE_BYTES) {
    return { error: 'IMAGE_TOO_LARGE', message: '사진 용량이 너무 큽니다(3MB 이하). 조금 작게 찍거나 골라 주세요.' };
  }
  return { mime: mime, base64: b64, bytes: bytes.length };
}

async function verifyUser(token) {
  const supabaseUrl = String(process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || DEFAULT_SUPABASE_KEY;
  let r;
  try {
    r = await fetch(supabaseUrl + '/auth/v1/user', {
      method: 'GET',
      headers: { apikey: supabaseKey, Authorization: 'Bearer ' + token, Accept: 'application/json' }
    });
  } catch (e) {
    return { ok: false, unavailable: true };
  }
  if (!r.ok) return { ok: false };
  let user = null;
  try { user = await r.json(); } catch (e) { return { ok: false }; }
  if (!user || !user.id) return { ok: false };
  // 회원 정보(이름·전화번호)까지 넣은 회원만 — 앱의 회원 전용 잠금 정책과 동일
  let profileComplete = true;
  try {
    const pr = await fetch(supabaseUrl + '/rest/v1/profiles?id=eq.' + encodeURIComponent(user.id) + '&select=name,phone', {
      method: 'GET',
      headers: { apikey: supabaseKey, Authorization: 'Bearer ' + token, Accept: 'application/json' }
    });
    if (pr.status === 401 || pr.status === 403) return { ok: false };
    if (pr.ok) {
      const rows = await pr.json();
      const row = Array.isArray(rows) ? rows[0] : null;
      profileComplete = !!(row && String(row.name || '').trim() && String(row.phone || '').trim());
    }
  } catch (e) { /* 프로필 조회가 일시적으로 실패하면 세션 유효성만으로 통과 */ }
  return { ok: true, user: user, profileComplete: profileComplete };
}

const BRAND_ALIASES = [
  ['삼성전자 fcu', '삼성전자 FCU'], ['삼성 fcu', '삼성전자 FCU'], ['fcu', '삼성전자 FCU'],
  ['삼성전자', '삼성전자'], ['삼성', '삼성전자'], ['samsung', '삼성전자'],
  ['lg전자', 'LG전자'], ['lg 휘센', 'LG전자'], ['lg휘센', 'LG전자'], ['엘지', 'LG전자'], ['lg', 'LG전자'],
  ['캐리어', '캐리어'], ['carrier', '캐리어'], ['오텍', '캐리어'],
  ['위니아', '위니아'], ['대우', '위니아'], ['winia', '위니아'],
  ['파세코', '파세코'], ['paseco', '파세코'],
  ['신우공조', '신우공조'], ['신우', '신우공조'],
  ['에이피', '에이피(주)'], ['ap', '에이피(주)']
];

function canonicalBrand(v) {
  const s = String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return '';
  for (const pair of BRAND_ALIASES) {
    if (s === pair[0] || s.indexOf(pair[0]) >= 0) return pair[1];
  }
  return String(v || '').trim();
}

function normCode(v) {
  return String(v || '').toUpperCase().replace(/\s+/g, '').replace(/[·,]/g, '');
}

function extractCodeTokens(text) {
  const out = [];
  const s = String(text || '');
  const re = /\b(?:CH\s?\d{1,3}|C\s?\d{2,3}|E\s?\d{2,3}|P\s?\d{2,3}|F\s?\d{2,3}|ER\s?\d{1,2})\b/gi;
  let m;
  while ((m = re.exec(s))) out.push(m[0]);
  return out;
}

function normalizeAnalysis(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max || 400);
  const candidates = arr(r.candidates).map((c) => {
    if (typeof c === 'string') return { code: str(c, 16), confidence: 0.5, reason: '' };
    const o = (c && typeof c === 'object') ? c : {};
    let conf = Number(o.confidence);
    if (!isFinite(conf)) conf = 0.5;
    if (conf > 1) conf = conf / 100;
    conf = Math.max(0, Math.min(1, conf));
    return { code: str(o.code, 16).toUpperCase(), confidence: Math.round(conf * 100) / 100, reason: str(o.reason, 200) };
  }).filter((c) => c.code).slice(0, 5);
  const displayCode = str(r.displayedCode, 16).toUpperCase();
  const brand = canonicalBrand(r.brand);
  return {
    isAirconPhoto: r.isAirconPhoto !== false,
    brand: brand,
    brandName: brand,
    deviceType: str(r.deviceType, 40),
    displayType: str(r.displayType, 40),
    displayedCode: displayCode,
    visibleIcons: arr(r.visibleIcons).map((x) => str(x, 40)).filter(Boolean).slice(0, 8),
    candidates: candidates,
    summary: str(r.summary, 500),
    nextSteps: arr(r.nextSteps).map((x) => str(x, 160)).filter(Boolean).slice(0, 5),
    needMore: str(r.needMore, 300)
  };
}

function matchEntries(analysis) {
  const entries = loadEntries();
  if (!entries.length) return [];
  const wanted = [];   // { code, conf, reason, from }
  if (analysis.displayedCode) wanted.push({ code: analysis.displayedCode, conf: 0.95, reason: '표시 코드', from: 'display' });
  for (const c of analysis.candidates) wanted.push({ code: c.code, conf: c.confidence, reason: c.reason, from: 'candidate' });
  for (const tok of extractCodeTokens(analysis.summary)) wanted.push({ code: tok, conf: 0.55, reason: '요약에 언급', from: 'summary' });
  for (const tok of extractCodeTokens(analysis.needMore)) wanted.push({ code: tok, conf: 0.4, reason: '추가 확인 안내', from: 'needMore' });

  const best = new Map();
  for (const w of wanted) {
    const nc = normCode(w.code);
    if (!nc) continue;
    const digits = /^\d{1,3}$/.test(nc) ? String(parseInt(nc, 10)) : null;
    for (const e of entries) {
      let hit = null;
      if (e.codes && e.codes.length) {
        for (const c of e.codes) {
          const cn = normCode(c);
          if (cn === nc) { hit = c; break; }
        }
        if (!hit && digits) {
          for (const c of e.codes) {
            const m = normCode(c).match(/(\d+)$/);
            if (m && String(parseInt(m[1], 10)) === digits) { hit = c; break; }
          }
        }
      }
      if (!hit) continue;
      const brandBonus = analysis.brandName && e.brandName === analysis.brandName ? 0.05 : 0;
      const conf = Math.max(0, Math.min(1, (w.from === 'display' ? 0.95 : w.conf) + brandBonus));
      const prev = best.get(e.id);
      if (!prev || conf > prev.confidence) {
        best.set(e.id, {
          id: e.id, brand: e.brand, brandName: e.brandName, code: hit,
          matchedCode: hit, confidence: Math.round(conf * 100) / 100,
          reason: w.reason || '', from: w.from,
          codes: (e.codes || []).slice(0, 6), display: e.display, cause: e.cause,
          category: e.category, device: e.device || [], section: e.section || '',
          sectionTitle: e.sectionTitle || '', check: e.check || '',
          steps: (e.steps || []).slice(0, 6), reset: e.reset || '', kind: e.kind || 'code'
        });
      }
    }
  }
  return Array.from(best.values())
    .sort((a, b) => b.confidence - a.confidence || String(a.matchedCode).localeCompare(String(b.matchedCode), 'ko', { numeric: true }))
    .slice(0, 6)
    .map((m) => ({
      id: m.id, brand: m.brand, brandName: m.brandName, code: m.code, matchedCode: m.matchedCode,
      confidence: m.confidence, reason: m.reason,
      codes: m.codes, display: m.display, cause: m.cause, category: m.category, device: m.device,
      section: m.section, sectionTitle: m.sectionTitle, check: m.check, steps: m.steps, reset: m.reset, kind: m.kind
    }));
}

function buildPrompt(analysisHint) {
  const hint = String(analysisHint || '').trim().slice(0, MAX_HINT_CHARS);
  return [
    '너는 한국의 에어컨 현장 기사님을 돕는 에어컨 에러코드·표시부 판독 전문가다.',
    '첨부한 사진 1장은 에어컨 실내기/실외기 표시부, 에러코드 표시창, 또는 깜빡이는 램프(아이콘)를 찍은 사진이다.',
    '사진에서 실제로 보이는 근거만으로 판독하고, 보이지 않는 내용은 추측하지 마라.',
    '사진 한 장으로는 깜빡임/점멸 횟수는 알 수 없으므로, 깜빡임 여부가 불확실하면 needMore에 "영상 5~10초 촬영" 또는 "표시부 아이콘·램프 눌러 찾기"를 안내하라.',
    '',
    '수록 브랜드와 코드 형식(반드시 이 형식에 맞는 코드만 후보로 제시):',
    '- 삼성전자 / 삼성전자 FCU: C###, E###, P###, F### (숫자 3자리, 예: C101, E154, P701) · 일부 E1~E9, FCU E###(예: E153, E163)',
    '- LG전자: CH##~CH### (예: CH04, CH21, CH106)',
    '- 캐리어: E0~E8, F1~F4, EE, FL, P1~P8, FA, FE, EC, EF, Er 1~Er 46, Ft, PE 등',
    '- 위니아: E1~E9, H6, F1, F2, SE, AU, CL, CF, d6, Fu 등',
    '- 파세코: E1~E8, dF, OP 등',
    '- 신우공조: X1~X6 / 에이피(주): E1~E6',
    '',
    '다음 JSON 스키마 그대로 한국어로만 답하라. 코드 후보가 없으면 candidates는 빈 배열로 둬라.',
    '{',
    '  "isAirconPhoto": true/false (에어컨 표시부·에러코드·램프 사진인지),',
    '  "brand": "삼성전자" | "LG전자" | "캐리어" | "위니아" | "파세코" | "삼성전자 FCU" | "신우공조" | "에이피(주)" | "",',
    '  "deviceType": "천장형 4WAY" | "벽걸이" | "스탠드" | "실외기" | "시스템" | "창문형" | "이동식" | "",',
    '  "displayType": "아이콘·램프 표시부" | "색 램프" | "숫자·문자 표시창" | "리모컨" | "기타" | "",',
    '  "displayedCode": "사진에 표시된 에러코드 원문 (없으면 빈 문자열)",',
    '  "visibleIcons": ["보이는 아이콘·램프와 상태 (예: 물방울 깜박, 시계 켜짐)"],',
    '  "candidates": [{"code": "코드", "confidence": 0.0~1.0, "reason": "사진에서 그렇게 본 근거"}],  // 최대 3개, 확실한 것만',
    '  "summary": "사진에서 확인되는 내용을 기사님께 2~3문장으로 설명",',
    '  "nextSteps": ["안전한 현장 확인 순서 2~4개 (전원 차단·차단기 리셋·커넥터·센서·모터 등)"],',
    '  "needMore": "판독을 확정하려면 더 필요한 사진/영상 촬영 안내 (없으면 빈 문자열)"',
    '}',
    '주의: 냉매 회수·충전, 인버터 기판 단품 시험은 자격·장비가 필요한 작업이므로 전원을 내린 상태에서 지도자 입회하에 하라고 안내하라.',
    hint ? ('현장 메모(참고용, 사진과 다르면 사진을 우선): ' + hint) : ''
  ].filter(Boolean).join('\n');
}

async function callGemini(model, apiKey, image, hint) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  const body = {
    contents: [{
      role: 'user',
      parts: [
        { text: buildPrompt(hint) },
        { inline_data: { mime_type: image.mime, data: image.base64 } }
      ]
    }],
    generationConfig: {
      temperature: 0.1,
      topP: 0.8,
      maxOutputTokens: 1400,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          isAirconPhoto: { type: 'BOOLEAN' },
          brand: { type: 'STRING' },
          deviceType: { type: 'STRING' },
          displayType: { type: 'STRING' },
          displayedCode: { type: 'STRING' },
          visibleIcons: { type: 'ARRAY', items: { type: 'STRING' } },
          candidates: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                code: { type: 'STRING' },
                confidence: { type: 'NUMBER' },
                reason: { type: 'STRING' }
              },
              required: ['code']
            }
          },
          summary: { type: 'STRING' },
          nextSteps: { type: 'ARRAY', items: { type: 'STRING' } },
          needMore: { type: 'STRING' }
        },
        required: ['isAirconPhoto', 'brand', 'displayedCode', 'candidates', 'summary', 'nextSteps']
      }
    }
  };
  let r;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS)
    });
  } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return { ok: false, kind: 'timeout' };
    return { ok: false, kind: 'network' };
  }
  if (!r.ok) {
    let detail = '';
    try { detail = (await r.text()).slice(0, 300); } catch (e) {}
    console.error('[photo-ai] gemini status', r.status, detail.replace(/key=[^&\s]+/gi, 'key=[redacted]'));
    if (r.status === 429) return { ok: false, kind: 'busy' };
    if (r.status === 401 || r.status === 403) return { ok: false, kind: 'key_invalid' };
    return { ok: false, kind: 'upstream' };
  }
  let data = null;
  try { data = await r.json(); } catch (e) { return { ok: false, kind: 'bad_response' }; }
  const cand = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
  const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  const text = parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('').trim();
  if (!text) {
    const blocked = data && data.promptFeedback && data.promptFeedback.blockReason;
    console.error('[photo-ai] gemini empty result', blocked || (cand && cand.finishReason) || 'unknown');
    return { ok: false, kind: 'blocked' };
  }
  let obj = null;
  try {
    let s = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) s = s.slice(a, b + 1);
    obj = JSON.parse(s);
  } catch (e) {
    console.error('[photo-ai] gemini bad json');
    return { ok: false, kind: 'bad_response' };
  }
  return { ok: true, raw: obj };
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST 요청만 받습니다.');
  }
  // 1) 로그인(회원) 확인 — 키 연결 여부와 무관하게 먼저 확인한다
  const authz = String(req.headers.authorization || req.headers.Authorization || '');
  const m = authz.match(/^Bearer\s+(.+)$/i);
  if (!m || !m[1].trim()) {
    return fail(res, 401, 'AUTH_REQUIRED', '로그인이 필요합니다. 로그인하신 뒤 다시 이용해 주세요.');
  }
  const v = await verifyUser(m[1].trim());
  if (!v.ok) {
    if (v.unavailable) return fail(res, 503, 'AUTH_UNAVAILABLE', '로그인 확인 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    return fail(res, 401, 'AUTH_REQUIRED', '로그인 정보가 만료되었거나 확인되지 않았습니다. 다시 로그인해 주세요.');
  }
  if (!v.profileComplete) {
    return fail(res, 403, 'PROFILE_INCOMPLETE', '회원 정보(이름·전화번호)를 먼저 넣어 주세요. 더보기 탭의 내 계정에서 확인할 수 있습니다.');
  }

  // 2) 서버 키 확인 — 없으면 깨지지 않고 명확한 안내(클라이언트는 표시부 찾기/영상 판독으로 폴백)
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  if (!apiKey) {
    return fail(res, 503, 'AI_KEY_NOT_CONFIGURED',
      '사진 AI 판독 서버 키(GEMINI_API_KEY)가 아직 설정되지 않았습니다. 지금은 표시부 아이콘·램프 눌러 찾기나 영상 판독을 이용해 주세요.',
      { fallback: 'panel' });
  }

  // 3) 요청 본문 검증
  const body = readBody(req);
  if (!body || typeof body !== 'object') {
    return fail(res, 400, 'INVALID_REQUEST', '요청 형식을 읽지 못했습니다. 사진을 다시 골라 주세요.');
  }
  const img = parseImageField(body);
  if (img.error) {
    const st = img.error === 'IMAGE_TOO_LARGE' ? 413 : img.error === 'UNSUPPORTED_MEDIA_TYPE' ? 415 : 400;
    return fail(res, st, img.error, img.message);
  }
  const hint = typeof body.hint === 'string' ? body.hint.slice(0, MAX_HINT_CHARS) : '';

  // 4) Gemini Vision 호출
  const model = String(process.env.GEMINI_MODEL || DEFAULT_MODEL).trim().replace(/[^A-Za-z0-9._-]/g, '') || DEFAULT_MODEL;
  const g = await callGemini(model, apiKey, img, hint);
  if (!g.ok) {
    if (g.kind === 'timeout') return fail(res, 504, 'AI_TIMEOUT', '사진 판독이 오래 걸려 끝나지 않았습니다. 잠시 뒤 다시 시도해 주세요.');
    if (g.kind === 'busy') return fail(res, 429, 'AI_BUSY', '지금 사진 판독 요청이 많습니다. 잠시 뒤 다시 시도해 주세요.');
    if (g.kind === 'key_invalid') return fail(res, 503, 'AI_KEY_INVALID', '사진 AI 판독 서버 키가 유효하지 않습니다. 운영자에게 알려 주세요.');
    if (g.kind === 'blocked') return fail(res, 422, 'AI_NO_RESULT', '사진에서 판독할 수 있는 내용을 찾지 못했습니다. 표시부·코드가 잘 보이게 다시 찍어 주세요.');
    if (g.kind === 'network') return fail(res, 502, 'AI_UPSTREAM_ERROR', 'AI 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    return fail(res, 502, 'AI_UPSTREAM_ERROR', 'AI가 사진을 판독하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  }

  // 5) 결과 정규화 + 706건 DB 대조
  const analysis = normalizeAnalysis(g.raw);
  const matches = matchEntries(analysis);
  return send(res, 200, {
    ok: true,
    analysis: analysis,
    matches: matches,
    model: model,
    notice: 'AI 판독 결과는 참고용입니다. 최종 확인은 제품 표시부와 제조사 공식 표로 해 주세요.'
  });
}

handler._internals = {
  parseImageField: parseImageField,
  normalizeAnalysis: normalizeAnalysis,
  matchEntries: matchEntries,
  canonicalBrand: canonicalBrand,
  normCode: normCode,
  loadEntries: loadEntries,
  buildPrompt: buildPrompt
};

module.exports = handler;
