// Unsichtbares Captcha (Cap, Proof of Work) für das Absenden. Das Widget fragt
// GET /v1/widget/config, lädt bei Bedarf das Cap-Skript vom API-Server und schickt
// die Lösung als Header `X-Cap-Token` mit. Scheitert etwas davon, wird ohne Lösung
// gesendet — ob das Formular sie verlangt, entscheidet der Server.

import type { CaptchaConfig } from './types'
import { parseCaptchaConfig } from './safety'

interface CapSolver {
  solve(): Promise<{ token?: string } | undefined>
  token?: string | null
  widget?: HTMLElement
}

interface CapWindow extends Window {
  Cap?: new (options: { apiEndpoint: string }) => CapSolver
  CAP_CUSTOM_WASM_URL?: string
  CAP_CUSTOM_HASHWX_URL?: string
  CAP_PAKO_URL?: string
  CAP_DISABLE_WIDGET_REF?: boolean
}

/** So lange wartet das Absenden höchstens auf die Lösung. */
const SOLVE_TIMEOUT_MS = 20000

let scriptPromise: Promise<void> | null = null

function loadCapScript(config: CaptchaConfig): Promise<void> {
  const w = window as CapWindow
  if (w.Cap) return Promise.resolve()
  if (scriptPromise) return scriptPromise
  // Vor dem Laden setzen: Cap holt seine Dateien sonst von einem CDN.
  w.CAP_CUSTOM_WASM_URL ??= config.wasm_url
  w.CAP_CUSTOM_HASHWX_URL ??= config.hashwx_url
  w.CAP_PAKO_URL ??= 'data:text/javascript,'
  w.CAP_DISABLE_WIDGET_REF ??= true
  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = config.script_url
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      scriptPromise = null
      reject(new Error('cap script'))
    }
    document.head.appendChild(script)
  })
  return scriptPromise
}

/** Ergebnis oder `fallback`, wenn das Promise scheitert oder zu lange braucht. */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      },
    )
  })
}

export class CaptchaSolver {
  private config: Promise<CaptchaConfig | null> | null = null
  private pending: Promise<string> | null = null
  private apiUrl: string
  private widgetToken: string

  constructor(apiUrl: string, widgetToken: string) {
    this.apiUrl = apiUrl
    this.widgetToken = widgetToken
  }

  /** Schon beim Öffnen des Formulars rechnen, damit das Absenden nicht wartet. */
  prepare() {
    void this.solveAhead()
  }

  /** Lösung für genau eine Anfrage; leer, wenn es kein Captcha gibt oder es scheitert. */
  async take(): Promise<string> {
    const token = await withTimeout(this.solveAhead(), SOLVE_TIMEOUT_MS, '')
    this.pending = null
    return token
  }

  private solveAhead(): Promise<string> {
    this.pending ??= this.solve().catch(() => '')
    return this.pending
  }

  private loadConfig(): Promise<CaptchaConfig | null> {
    this.config ??= fetch(`${this.apiUrl}/v1/widget/config`, {
      headers: { Authorization: `Bearer ${this.widgetToken}` },
    })
      .then(async (resp) => {
        // Nicht merken (z. B. 429): der nächste Versuch fragt erneut.
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const config = parseCaptchaConfig(await resp.json(), this.apiUrl)
        if (config !== 'rejected') return config
        console.warn(
          '[accountdesk-widget] Captcha übersprungen: Skript und Dateien müssen vom selben Host ' +
            'kommen wie api-url.',
        )
        return null
      })
      .catch(() => {
        this.config = null
        return null
      })
    return this.config
  }

  private async solve(): Promise<string> {
    const config = await this.loadConfig()
    if (!config) return ''
    await loadCapScript(config)
    const Cap = (window as CapWindow).Cap
    if (!Cap) return ''
    const cap = new Cap({ apiEndpoint: config.endpoint })
    try {
      const result = await cap.solve()
      return cap.token || result?.token || ''
    } finally {
      cap.widget?.remove()
    }
  }
}
