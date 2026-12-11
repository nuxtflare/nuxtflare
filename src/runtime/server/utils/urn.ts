import { createError } from "nuxt/server"

/** Safe URN pattern: alphanumeric segments separated by colons, dots, hyphens, underscores. */
const TARGET_URN_RE = /^[a-zA-Z0-9:._-]{1,512}$/

/**
 * Returns true if the given string is a valid, safe targetUrn. Does NOT throw — callers decide how
 * to surface the error.
 */
export function isValidTargetUrn(urn: string): boolean {
  return Boolean(urn && TARGET_URN_RE.test(urn))
}

/**
 * Validates that a targetUrn is a safe, structured identifier. Throws an HTTP 400 createError if
 * invalid.
 */
export function validateTargetUrn(urn: string): void {
  if (!isValidTargetUrn(urn)) {
    throw createError({
      statusCode: 400,
      statusMessage:
        "Invalid targetUrn. Must be a safe identifier (alphanumeric, colon, dot, hyphen, underscore; max 512 chars).",
    })
  }
}

/** Throws a plain Error if the targetUrn is invalid. Convenient in test or non-HTTP contexts. */
export function assertValidTargetUrn(urn: string): void {
  if (!isValidTargetUrn(urn)) {
    throw new Error(
      "Invalid targetUrn. Must be a safe identifier (alphanumeric, colon, dot, hyphen, underscore; max 512 chars).",
    )
  }
}
