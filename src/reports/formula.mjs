// A small subset of JavaScript expressions: no string values, dynamic properties,
// arbitrary calls, coercion or side effects. Inputs and recursive depth are bounded.
export const MAX_ITEM_FORMULA = 240
export function parseFormula(input, limit = MAX_ITEM_FORMULA) {
  if (typeof input !== 'string' || input.length > limit) throw Error('formula is too long')
  const tokens = input.match(/\s+|(?:\d+(?:\.\d*)?|\.\d+)|[a-zA-Z_][\w]*|[+*/%().,-]|./gu)
    ?.filter(token => !/^\s+$/.test(token)) ?? []
  let i = 0
  const eat = token => tokens[i] === token && (++i, true)
  const functions = {
    min: [2, Math.min], max: [2, Math.max], ceil: [1, Math.ceil], floor: [1, Math.floor], round: [1, Math.round],
  }
  function atom(depth) {
    if (depth > 24) throw Error('formula is too deeply nested')
    if (eat('+')) return atom(depth + 1)
    if (eat('-')) { const expr = atom(depth + 1); return env => -expr(env) }
    if (eat('(')) {
      const expr = expression(depth + 1)
      if (!eat(')')) throw Error('expected a closing parenthesis')
      return expr
    }
    const token = tokens[i++]
    if (token && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) return () => Number(token)
    if (token === 'targetShirts') return env => env.targetShirts
    if (token === 'counts' && eat('.')) {
      const code = tokens[i++]
      if (!code || !/^[a-zA-Z_]\w*$/.test(code) || Object.hasOwn(Object.prototype, code) || code === 'prototype') {
        throw Error('expected an item code after counts.')
      }
      return env => Object.hasOwn(env.counts, code) ? env.counts[code] : 0
    }
    const functionName = token === 'Math' && eat('.') ? tokens[i++] : token
    if (functionName && Object.hasOwn(functions, functionName) && eat('(')) {
      const [arity, fn] = functions[functionName]
      const args = [expression(depth + 1)]
      if (arity === 2) {
        if (!eat(',')) throw Error('expected two arguments')
        args.push(expression(depth + 1))
      }
      if (!eat(')')) throw Error('expected a closing parenthesis')
      return env => fn(...args.map(arg => arg(env)))
    }
    throw Error('expected a number, targetShirts, counts.CodeName, or a supported function')
  }
  function product(depth) {
    let left = atom(depth)
    while (['*', '/', '%'].includes(tokens[i])) {
      const op = tokens[i++], before = left, right = atom(depth)
      left = env => {
        const a = before(env), b = right(env)
        return op === '*' ? a * b : b === 0 ? NaN : op === '/' ? a / b : a % b
      }
    }
    return left
  }
  function expression(depth) {
    let left = product(depth)
    while (['+', '-'].includes(tokens[i])) {
      const op = tokens[i++], before = left, right = product(depth)
      left = env => op === '+' ? before(env) + right(env) : before(env) - right(env)
    }
    return left
  }
  const calculate = expression(0)
  if (i !== tokens.length) throw Error('unexpected input after expression')
  return calculate
}

export function formulaTarget(calculate, env, max = 1_000_000) {
  const value = calculate(env)
  return Number.isFinite(value) ? Math.min(max, Math.max(0, Math.ceil(value))) : null
}
