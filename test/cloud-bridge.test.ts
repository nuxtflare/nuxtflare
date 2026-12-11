import { afterEach, describe, expect, it } from "vite-plus/test"

import { verifyCloudSecret } from "../src/runtime/server/utils/auth/cloud-auth"

function makeEvent(authHeader?: string, envSecret?: string) {
  return {
    context: {
      cloudflare: {
        env: envSecret ? { FLARE_CLOUD_SECRET: envSecret } : {},
      },
    },
    headers: new Headers(authHeader ? { authorization: authHeader } : {}),
    req: {
      headers: new Headers(authHeader ? { authorization: authHeader } : {}),
    },
  } as any
}

describe("verifyCloudSecret", () => {
  const prevEnv = process.env.FLARE_CLOUD_SECRET

  afterEach(() => {
    if (prevEnv === undefined) delete process.env.FLARE_CLOUD_SECRET
    else process.env.FLARE_CLOUD_SECRET = prevEnv
  })

  it("fails closed when FLARE_CLOUD_SECRET is not set", () => {
    delete process.env.FLARE_CLOUD_SECRET
    expect(() => verifyCloudSecret(makeEvent("Bearer anything"))).toThrow()
  })

  it("rejects missing or wrong Bearer token", () => {
    expect(() => verifyCloudSecret(makeEvent(undefined, "super-secret-123"))).toThrow()
    expect(() => verifyCloudSecret(makeEvent("Bearer wrong-secret", "super-secret-123"))).toThrow()
  })

  it("accepts matching Bearer token", () => {
    expect(() =>
      verifyCloudSecret(makeEvent("Bearer super-secret-123", "super-secret-123")),
    ).not.toThrow()
  })
})
