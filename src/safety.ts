import type { ApiResponse, CaptchaConfig, SuggestResult } from './types'

// Reine Hilfsfunktionen ohne DOM-Zugriff — einzeln testbar (test/safety.test.ts).

/** Text für HTML-Inhalt und Attributwerte in doppelten Anführungszeichen maskieren. */
export function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Hosts, für die `http:` erlaubt bleibt (lokale Entwicklung). */
const LOCAL_HOSTS = ['localhost', '127.0.0.1']

/**
 * Prüft das Attribut `api-url`. Das Widget schickt Widget-Token, Formularinhalte
 * und Anhänge dorthin — unverschlüsselt (`http:`) oder an ein anderes Schema
 * (`javascript:`, `data:` …) darf nichts davon gehen. Erlaubt ist nur `https:`,
 * für die Entwicklung zusätzlich `http://localhost` und `http://127.0.0.1`.
 * Relative Angaben werden gegen `base` (die Seite) aufgelöst.
 *
 * Rückgabe: die normalisierte Adresse ohne abschließenden Schrägstrich, oder
 * `null`, wenn sie nicht verwendet werden darf.
 */
export function checkApiUrl(raw: string, base?: string): string | null {
  let url: URL
  try {
    url = new URL(raw.trim(), base)
  } catch {
    return null
  }
  const allowed =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname))
  if (!allowed || url.username || url.password) return null
  return url.href.replace(/\/+$/, '')
}

/**
 * Adresse einer Datei, die das Widget in die einbindende Seite nachlädt (Captcha-Skript).
 * Das Skript läuft mit allen Rechten dieser Seite — deshalb nur vom selben Ursprung
 * (Schema, Host, Port) wie die geprüfte `api-url`, egal was die API-Antwort nennt.
 */
export function sameOriginUrl(raw: unknown, apiUrl: string): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const api = new URL(apiUrl)
    const url = new URL(raw.trim(), api)
    // Schema extra: `blob:https://host/…` nennt denselben Ursprung
    if (url.origin !== api.origin || url.protocol !== api.protocol) return null
    if (url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * Antwort von GET /v1/widget/config. `null` = kein Captcha eingerichtet, `'rejected'` =
 * eingerichtet, aber mit Adressen, die nicht verwendet werden dürfen.
 */
export function parseCaptchaConfig(
  data: unknown,
  apiUrl: string,
): CaptchaConfig | null | 'rejected' {
  const captcha = isRecord(data) && isRecord(data.captcha) ? data.captcha : {}
  const endpoint = text(captcha.endpoint).trim()
  if (!endpoint) return null
  // Der Captcha-Dienst selbst darf auf einem anderen Host liegen: von dort kommen nur Daten.
  if (!checkApiUrl(endpoint)) return 'rejected'
  const script = sameOriginUrl(captcha.script_url, apiUrl)
  const wasm = sameOriginUrl(captcha.wasm_url, apiUrl)
  const hashwx = sameOriginUrl(captcha.hashwx_url, apiUrl)
  if (!script || !wasm || !hashwx) return 'rejected'
  return { endpoint, script_url: script, wasm_url: wasm, hashwx_url: hashwx }
}

/** Ganzzahl aus einem Attribut: unbrauchbar oder unter `min` → Standard, über `max` → `max`. */
export function intAttr(raw: string | null, def: number, min: number, max: number): number {
  const value = parseInt(raw ?? '', 10)
  if (!Number.isFinite(value) || value < min) return def
  return Math.min(value, max)
}

/** Einer der erlaubten Werte, sonst der erste. */
export function oneOf<T extends string>(raw: string | null, allowed: readonly [T, ...T[]]): T {
  return allowed.find((value) => value === raw) ?? allowed[0]
}

const DEFAULT_FILE_TYPES = '.pdf,.jpg,.jpeg,.png,.gif,.doc,.docx,.txt,.zip'

/**
 * Attribut `allowed-file-types`: nur Einträge, die eine Endung oder ein MIME-Typ sein können.
 * Leeres Attribut = keine Einschränkung; bleibt von einer Angabe nichts übrig, gilt der Standard.
 */
export function parseFileTypes(raw: string | null): string[] {
  const split = (list: string) =>
    list
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  const wanted = split(raw ?? DEFAULT_FILE_TYPES)
  const valid = wanted.filter((entry) => /^[\w.+/*-]+$/.test(entry))
  return wanted.length > 0 && valid.length === 0 ? split(DEFAULT_FILE_TYPES) : valid
}

/** JSON lesen; `null`, wenn der Text keins ist (z. B. die HTML-Fehlerseite eines Proxys). */
export function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** Antwort von POST /v1/widget/ticket — auch Unerwartetes (HTML-Fehlerseite, andere Typen) ergibt etwas Anzeigbares. */
export function parseApiResponse(data: unknown): ApiResponse {
  if (!isRecord(data)) return { success: false }
  const error = isRecord(data.error) ? text(data.error.message) : text(data.error)
  const ticketId = Number(data.ticket_id)
  const retryAfter = Number(data.retry_after)
  return {
    success: Boolean(data.success),
    ticket_id: Number.isInteger(ticketId) && ticketId > 0 ? ticketId : undefined,
    error: error || undefined,
    code: text(data.code) || undefined,
    retry_after: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
  }
}

/** Artikelvorschläge: Einträge ohne Titel fallen weg, Links nur mit http(s). */
export function parseSuggestResults(data: unknown): SuggestResult[] {
  if (!isRecord(data) || !Array.isArray(data.suggest_aa)) return []
  return data.suggest_aa.filter(isRecord).flatMap((entry) => {
    const repo_name = text(entry.repo_name)
    const path = text(entry.path)
    if (!repo_name || !path) return []
    const url = text(entry.url).trim()
    return [
      {
        repo_name,
        path,
        snippet: text(entry.snippet),
        url: /^https?:\/\//i.test(url) ? url : '',
      },
    ]
  })
}
