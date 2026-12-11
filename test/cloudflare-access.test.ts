import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test"

vi.mock("nuxt/server", () => ({
  getRequestHeader: (event: any, name: string) => {
    const headers = event?.headers || {}
    return headers[name.toLowerCase()] ?? headers[name] ?? undefined
  },
  createError: (opts: any) => {
    const err = new Error(opts.message || opts.statusMessage || "Error") as Error & {
      statusCode?: number
      statusMessage?: string
    }
    err.statusCode = opts.statusCode
    err.statusMessage = opts.statusMessage
    return err
  },
}))

vi.mock("../src/runtime/server/utils/config", () => ({
  getNuxtFlareConfig: () => ({}),
}))

import {
  clearCloudflareAccessJwksCache,
  getCloudflareAccessClaims,
  requireCloudflareAccess,
  verifyCloudflareAccessJwt,
} from "../src/runtime/server/utils/auth/cloudflare-access"

function toBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

async function signJwt(
  payload: Record<string, unknown>,
  privateKey: CryptoKey,
  kid = "test-kid-1",
): Promise<string> {
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }))
  const body = toBase64Url(JSON.stringify(payload))
  const signingInput = `${header}.${body}`
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(signingInput),
  )
  return `${signingInput}.${toBase64Url(new Uint8Array(sig))}`
}

describe("Cloudflare Access JWT verification", () => {
  let keyPair: CryptoKeyPair
  let publicJwk: JsonWebKey & { kid?: string }

  beforeAll(async () => {
    keyPair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )
    publicJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey & {
      kid?: string
    }
    publicJwk.kid = "test-kid-1"
  })

  afterEach(() => {
    clearCloudflareAccessJwksCache()
    vi.restoreAllMocks()
  })

  function mockJwksFetch() {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    )
  }

  it("verifies a valid RS256 Cloudflare Access JWT", async () => {
    mockJwksFetch()
    const now = Math.floor(Date.now() / 1000)
    const token = await signJwt(
      {
        aud: ["aud-123"],
        iss: "https://myteam.cloudflareaccess.com",
        sub: "user-abc",
        email: "dev@acme.com",
        iat: now,
        exp: now + 300,
      },
      keyPair.privateKey,
    )

    const claims = await verifyCloudflareAccessJwt(token, {
      teamDomain: "myteam",
      aud: "aud-123",
    })

    expect(claims.email).toBe("dev@acme.com")
    expect(claims.sub).toBe("user-abc")
  })

  it("rejects mismatched audience, issuer, or expired tokens", async () => {
    mockJwksFetch()
    const now = Math.floor(Date.now() / 1000)

    const badAud = await signJwt(
      {
        aud: ["other-aud"],
        iss: "https://myteam.cloudflareaccess.com",
        exp: now + 300,
      },
      keyPair.privateKey,
    )
    await expect(
      verifyCloudflareAccessJwt(badAud, { teamDomain: "myteam", aud: "aud-123" }),
    ).rejects.toThrow(/audience mismatch/)

    const badIss = await signJwt(
      {
        aud: ["aud-123"],
        iss: "https://evil.cloudflareaccess.com",
        exp: now + 300,
      },
      keyPair.privateKey,
    )
    await expect(
      verifyCloudflareAccessJwt(badIss, { teamDomain: "myteam", aud: "aud-123" }),
    ).rejects.toThrow(/issuer mismatch/)

    const expired = await signJwt(
      {
        aud: ["aud-123"],
        iss: "https://myteam.cloudflareaccess.com",
        exp: now - 120,
      },
      keyPair.privateKey,
    )
    await expect(
      verifyCloudflareAccessJwt(expired, { teamDomain: "myteam", aud: "aud-123" }),
    ).rejects.toThrow(/expired/)
  })

  it("enforces header presence and allowedDomains in requireCloudflareAccess", async () => {
    mockJwksFetch()
    const now = Math.floor(Date.now() / 1000)
    const token = await signJwt(
      {
        aud: ["aud-123"],
        iss: "https://myteam.cloudflareaccess.com",
        email: "alice@acme.com",
        exp: now + 300,
      },
      keyPair.privateKey,
    )

    await expect(
      requireCloudflareAccess({ headers: {} } as any, { teamDomain: "myteam", aud: "aud-123" }),
    ).rejects.toThrow(/Missing Cloudflare Access JWT/)

    const claims = await getCloudflareAccessClaims(
      { headers: { "cf-access-jwt-assertion": token } } as any,
      { teamDomain: "myteam", aud: "aud-123" },
    )
    expect(claims?.email).toBe("alice@acme.com")

    await expect(
      requireCloudflareAccess({ headers: { "cf-access-jwt-assertion": token } } as any, {
        teamDomain: "myteam",
        aud: "aud-123",
        allowedDomains: ["other.com"],
      }),
    ).rejects.toThrow(/domain is not authorized/)
  })
})
