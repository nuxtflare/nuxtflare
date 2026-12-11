import { readFileSync } from "node:fs"

function readStaticMatch(filePath: string, pattern: RegExp): string | undefined {
  try {
    const content = readFileSync(filePath, "utf-8")
    const match = pattern.exec(content)
    return match?.[1]?.trim() || undefined
  } catch {
    return undefined
  }
}

/** Extracts a static string property literal from a TS/JS config file. */
export function extractStaticStringProp(filePath: string, prop: string): string | undefined {
  return readStaticMatch(
    filePath,
    new RegExp(`(?:^|[\\s,{])${prop}\\s*:\\s*["'\`]([^"'\`]+)["'\`]`, "m"),
  )
}

/** Extracts a static numeric property literal from a TS/JS config file. */
export function extractStaticNumberProp(filePath: string, prop: string): number | undefined {
  const raw = readStaticMatch(
    filePath,
    new RegExp(`(?:^|[\\s,{])${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)`, "m"),
  )
  if (!raw) return undefined
  const num = Number(raw)
  return Number.isFinite(num) ? num : undefined
}

/** Extracts a static boolean property literal from a TS/JS config file. */
export function extractStaticBooleanProp(filePath: string, prop: string): boolean | undefined {
  const raw = readStaticMatch(
    filePath,
    new RegExp(`(?:^|[\\s,{])${prop}\\s*:\\s*(true|false)\\b`, "m"),
  )
  if (!raw) return undefined
  return raw === "true"
}
