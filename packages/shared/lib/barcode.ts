/** Barcodes: checking, generating and drawing EAN-13, EAN-8, UPC-A, UPC-E and Code 128. */
export type Symbology = 'EAN-13' | 'EAN-8' | 'UPC-A' | 'UPC-E' | 'Code 128'

/** GS1 check digit of the digits before it */
export function checkDigit(body: string): string {
  let sum = 0
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 ? 1 : 3)
  return String((10 - (sum % 10)) % 10)
}
const valid = (code: string) => checkDigit(code.slice(0, -1)) === code.at(-1)

/** UPC-E as the UPC-A number it stands for */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null
  const [n, a, b, c, d, e, last, check] = code as unknown as string[]
  const body = '012'.includes(last!) ? `${a}${b}${last}0000${c}${d}${e}` : last === '3' ? `${a}${b}${c}00000${d}${e}` : last === '4' ? `${a}${b}${c}${d}00000${e}` : `${a}${b}${c}${d}${e}0000${last}`
  const full = `${n}${body}${check}`
  return valid(full) ? full : null
}

/** What a scanned code is, or null when it cannot be one we know */
export function identify(code: string): Symbology | null {
  if (/^\d{13}$/.test(code) && valid(code)) return 'EAN-13'
  if (/^\d{12}$/.test(code) && valid(code)) return 'UPC-A'
  if (/^\d{8}$/.test(code)) {
    if (valid(code)) return 'EAN-8'
    if (expandUpcE(code)) return 'UPC-E'
  }
  return /^[\x20-\x7e]{1,80}$/.test(code) ? 'Code 128' : null
}
/** Codes that mean the same product, for looking one up: scanners report UPC-A with or without a leading zero. */
export function equivalents(code: string): string[] {
  const out = new Set([code])
  const upc = /^\d{8}$/.test(code) ? expandUpcE(code) : null
  if (upc) out.add(upc).add(`0${upc}`)
  if (/^\d{12}$/.test(code)) out.add(`0${code}`)
  if (/^0\d{12}$/.test(code)) out.add(code.slice(1))
  return [...out]
}

/** An EAN-13 for use inside the business: prefix 20 is reserved by GS1 for that. `n` up to ten digits. */
export function internalEan13(n: number): string {
  const body = `20${String(n).padStart(10, '0')}`
  if (body.length !== 12) throw new Error('Too many internal barcodes.')
  return body + checkDigit(body)
}

/**
 * Labels from a counter scale: PP IIIII C VVVVV K, with the item number, then a weight in grams or a price in cents.
 * The prefixes that mean weight or price are set on the scale, so they are settings here too.
 */
export function scaleLabel(code: string, prefixes: { weight: string[]; price: string[] }): { item: string; grams?: number; cents?: number } | null {
  if (!/^\d{13}$/.test(code) || !valid(code)) return null
  const prefix = code.slice(0, 2)
  const value = Number(code.slice(7, 12))
  const item = code.slice(2, 7)
  if (prefixes.weight.includes(prefix)) return { item, grams: value }
  if (prefixes.price.includes(prefix)) return { item, cents: value }
  return null
}

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const flip = (s: string) => [...s].map((c) => (c === '1' ? '0' : '1')).join('')
const R = L.map(flip)
const G = R.map((s) => [...s].reverse().join(''))
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
const UPCE = ['GGGLLL', 'GGLGLL', 'GGLLGL', 'GGLLLG', 'GLGGLL', 'GLLGGL', 'GLLLGG', 'GLGLGL', 'GLGLLG', 'GLLGLG']

const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 ' +
  '213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 ' +
  '112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 ' +
  '111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 ' +
  '124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ')

/** Code 128 symbol values, using the compact digit set for runs of digits */
export function code128Values(text: string): number[] {
  if (!/^[\x20-\x7e]+$/.test(text)) throw new Error('Code 128 cannot hold these characters.')
  const out: number[] = []
  let i = 0
  let set = ''
  while (i < text.length) {
    const digits = /^\d+/.exec(text.slice(i))?.[0].length ?? 0
    const useC = digits >= 4 && (digits % 2 === 0 || set === 'C') || (digits >= 2 && digits === text.length && digits % 2 === 0)
    if (useC) {
      if (set !== 'C') out.push(set ? 99 : 105)
      set = 'C'
      const pairs = Math.floor(digits / 2)
      for (let k = 0; k < pairs; k++, i += 2) out.push(Number(text.slice(i, i + 2)))
    } else {
      if (set !== 'B') out.push(set ? 100 : 104)
      set = 'B'
      out.push(text.charCodeAt(i++) - 32)
    }
  }
  const check = out.reduce((s, v, k) => s + v * Math.max(k, 1), 0) % 103
  return [...out, check, 106]
}

/** Black and white modules, without quiet zones */
export function modules(code: string, as: Symbology | null = identify(code)): string {
  if (as === 'EAN-13' || as === 'UPC-A') {
    const c = as === 'UPC-A' ? `0${code}` : code
    const left = [...c.slice(1, 7)].map((d, i) => (PARITY[Number(c[0])]![i] === 'L' ? L : G)[Number(d)]).join('')
    return `101${left}01010${[...c.slice(7)].map((d) => R[Number(d)]).join('')}101`
  }
  if (as === 'EAN-8') return `101${[...code.slice(0, 4)].map((d) => L[Number(d)]).join('')}01010${[...code.slice(4)].map((d) => R[Number(d)]).join('')}101`
  if (as === 'UPC-E') {
    const parity = code[0] === '0' ? UPCE[Number(code[7])]! : [...UPCE[Number(code[7])]!].map((p) => (p === 'L' ? 'G' : 'L')).join('')
    return `101${[...code.slice(1, 7)].map((d, i) => (parity[i] === 'L' ? L : G)[Number(d)]).join('')}010101`
  }
  if (as === 'Code 128') return code128Values(code).map((v) => [...C128[v]!].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('')).join('')
  throw new Error('This code cannot be drawn.')
}

export function barcodeSvg(code: string, { height = 60, module = 2, text = true } = {}): string {
  const bars = modules(code)
  const quiet = 10
  const width = (bars.length + quiet * 2) * module
  const rects = [...bars.matchAll(/1+/g)].map((m) => `<rect x="${(m.index + quiet) * module}" width="${m[0].length * module}" height="${height}"/>`).join('')
  const safe = code.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height + (text ? 16 : 0)}" role="img" aria-label="Barcode ${safe}"><rect width="100%" height="100%" fill="#fff"/>${rects}${text ? `<text x="${width / 2}" y="${height + 13}" font-family="monospace" font-size="13" text-anchor="middle">${safe}</text>` : ''}</svg>`
}
