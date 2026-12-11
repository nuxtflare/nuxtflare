/**
 * Strips JSONC single-line (`//`) and block (`/* ... *\/`) comments and trailing commas while
 * preserving string literals intact, then parses as JSON.
 */
export function parseJsonc<T = Record<string, any>>(input: string): T {
  let out = ""
  let inString = false
  let escaped = false
  let i = 0

  while (i < input.length) {
    const ch = input[i]!
    const next = input[i + 1]

    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      i++
      continue
    }

    if (ch === '"') {
      inString = true
      out += ch
      i++
      continue
    }

    // Single-line comment
    if (ch === "/" && next === "/") {
      i += 2
      while (i < input.length && input[i] !== "\n" && input[i] !== "\r") i++
      continue
    }

    // Block comment
    if (ch === "/" && next === "*") {
      i += 2
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i++
      i += 2
      continue
    }

    // Trailing comma before } or ]
    if (ch === ",") {
      let j = i + 1
      while (j < input.length) {
        const c = input[j]!
        if (c === " " || c === "\t" || c === "\r" || c === "\n") {
          j++
          continue
        }
        if (c === "/" && input[j + 1] === "/") {
          j += 2
          while (j < input.length && input[j] !== "\n" && input[j] !== "\r") j++
          continue
        }
        if (c === "/" && input[j + 1] === "*") {
          j += 2
          while (j < input.length && !(input[j] === "*" && input[j + 1] === "/")) j++
          j += 2
          continue
        }
        break
      }
      if (input[j] === "}" || input[j] === "]") {
        i++
        continue
      }
    }

    out += ch
    i++
  }

  return JSON.parse(out) as T
}
