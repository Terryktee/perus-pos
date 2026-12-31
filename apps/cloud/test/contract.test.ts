/** Every request written in the pages exists in the published API: its path, its method and the names of its filters.
 *  A misspelt filter is worse than a misspelt path: the server ignores it and the page shows too much. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

const root = join(import.meta.dirname, '..')
const spec = JSON.parse(readFileSync(join(root, '../../packages/shared/api/openapi.json'), 'utf8'))
const known = Object.entries<any>(spec.paths).map(([path, ops]) => ({ parts: path.replace('/api/v1/', '').split('/'), ops }))

interface Call { path: string; method?: string; names: string[]; where: string }

const find = (path: string) => {
  const parts = path.split('/')
  const fits = known.filter((k) => k.parts.length === parts.length && k.parts.every((p, i) => p === parts[i] || p.startsWith('{') || parts[i]!.includes('{}')))
  // A fixed word is a better match than a placeholder.
  return fits.sort((a, b) => b.parts.filter((p, i) => p === parts[i]).length - a.parts.filter((p, i) => p === parts[i]).length)[0]
}

/** The text of a path with `{}` for every inserted value; more than one when it is chosen with ? : */
function texts(n: ts.Expression | undefined): string[] {
  if (!n) return []
  if (ts.isStringLiteralLike(n)) return [n.text]
  if (ts.isTemplateExpression(n)) return [n.head.text + n.templateSpans.map((s) => `{}${s.literal.text}`).join('')]
  if (ts.isConditionalExpression(n)) return [...texts(n.whenTrue), ...texts(n.whenFalse)]
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return texts(n.expression)
  return []
}
const keys = (n: ts.Node | undefined): string[] =>
  n && ts.isObjectLiteralExpression(n) ? n.properties.flatMap((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? [p.name.text] : [])) : []
const prop = (n: ts.Node | undefined, name: string) => {
  const p = n && ts.isObjectLiteralExpression(n) ? n.properties.find((q) => q.name && ts.isIdentifier(q.name) && q.name.text === name) : undefined
  return p && ts.isPropertyAssignment(p) ? p.initializer : p && ts.isShorthandPropertyAssignment(p) ? p.name : undefined
}

function calls(file: string): Call[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const out: Call[] = []
  const add = (at: ts.Node, paths: string[], method: string | undefined, names: string[]) => {
    for (const text of paths) {
      const [path, query] = text.split('?')
      if (!path || path.startsWith('{}') || path.startsWith('/')) continue
      const inline = (query ?? '').split('&').map((q) => q.split('=')[0]!).filter((q) => q && !q.includes('{}'))
      out.push({ path, method, names: [...names, ...inline], where: `${file.slice(root.length + 1)}:${source.getLineAndCharacterOfPosition(at.getStart()).line + 1}` })
    }
  }
  const walk = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const [a, b] = n.arguments
      if (n.expression.text === 'api') {
        const methods = texts(prop(b, 'method'))
        for (const m of methods.length ? methods : [prop(b, 'body') ? 'POST' : prop(b, 'method') ? undefined : 'GET']) add(n, texts(a), m, keys(prop(b, 'query')))
      } else if (n.expression.text === 'useData') add(n, texts(a), 'GET', [])
      else if (n.expression.text === 'url' || n.expression.text === 'fileUrl') add(n, texts(a), 'GET', keys(b))
    }
    if (ts.isPropertyAssignment(n) && n.name.getText() === 'from') add(n, texts(n.initializer), 'GET', [])
    if (ts.isJsxAttribute(n) && n.name.getText() === 'path' && n.initializer) add(n, texts(ts.isJsxExpression(n.initializer) ? n.initializer.expression : (n.initializer as ts.StringLiteral)), 'GET', [])
    ts.forEachChild(n, walk)
  }
  walk(source)
  return out
}

const all = ['app', 'components', 'lib'].flatMap((d) =>
  (readdirSync(join(root, d), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => calls(join(root, d, f))))

test('every request of the pages is in the published API', () => {
  assert.ok(all.length > 150, `only ${all.length} requests were found: did the way they are written change?`)
  const wrong = all.flatMap((c) => {
    const op = find(c.path)
    if (!op) return [`${c.where} ${c.path}: no such path`]
    if (c.method && !op.ops[c.method.toLowerCase()]) return [`${c.where} ${c.method} ${c.path}: no such method`]
    return []
  })
  assert.deepEqual(wrong, [])
})

test('every filter name is one the API knows', () => {
  const wrong = all.flatMap((c) => {
    const op = find(c.path)?.ops[(c.method ?? 'GET').toLowerCase()]
    const names = new Set((op?.parameters ?? []).filter((p: any) => p.in === 'query').map((p: any) => p.name))
    return op ? c.names.filter((q) => !names.has(q) && q !== '_business').map((q) => `${c.where} ${c.path}: ${q}`) : []
  })
  assert.deepEqual(wrong, [])
})
