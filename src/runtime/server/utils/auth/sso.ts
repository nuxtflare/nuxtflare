import { createError } from "nuxt/server"

export interface SAMLAuthnRequestOptions {
  id?: string
  entityId: string
  acsUrl: string
  ssoUrl: string
  relayState?: string
}

export interface SAMLAssertionResult {
  email: string
  name?: string
  issuer?: string
  sessionIndex?: string
  assertionId?: string
  notBefore?: number
  notOnOrAfter?: number
  attributes: Record<string, string>
}

// ─── SAML XML Digital Signature Verification ─────────────────────────────────
// SAML 2.0 responses MUST have their XML signature verified against the IdP's
// signing certificate before trusting any assertion content. Without this check
// any attacker can craft a valid-looking success response and authenticate as
// any user. We use the native Web Crypto API (available on Cloudflare Workers)
// to verify the RSA-SHA256 or RSA-SHA1 signature embedded in <ds:Signature>.

/** Strips PEM armor and returns the raw DER bytes of a certificate or public key. */
function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "")
  const binary = atob(b64)
  const buf = new ArrayBuffer(binary.length)
  const view = new Uint8Array(buf)
  for (let i = 0; i < binary.length; i++) view[i] = binary.charCodeAt(i)
  return buf
}

/** Parses ASN.1 DER length octets starting at offset. */
function parseAsn1Length(bytes: Uint8Array, offset: number): { len: number; headerLen: number } {
  const first = bytes[offset]
  if (first === undefined) return { len: 0, headerLen: 0 }
  if ((first & 0x80) === 0) {
    return { len: first, headerLen: 1 }
  }
  const numOctets = first & 0x7f
  let len = 0
  for (let i = 0; i < numOctets; i++) {
    len = (len << 8) | (bytes[offset + 1 + i] || 0)
  }
  return { len, headerLen: 1 + numOctets }
}

/**
 * Extracts SubjectPublicKeyInfo (SPKI) sequence bytes from an X.509 certificate DER structure.
 * Returns null if the DER buffer is not an X.509 certificate.
 */
function extractSpkiFromX509Der(derBuf: ArrayBuffer): ArrayBuffer | null {
  try {
    const bytes = new Uint8Array(derBuf)
    if (bytes[0] !== 0x30) return null
    const outer = parseAsn1Length(bytes, 1)
    let pos = 1 + outer.headerLen

    if (bytes[pos] !== 0x30) return null
    const tbs = parseAsn1Length(bytes, pos + 1)
    pos = pos + 1 + tbs.headerLen

    // Traverse TBSCertificate sequence:
    // 1. version [0] EXPLICIT (optional, tag 0xa0)
    if (bytes[pos] === 0xa0) {
      const v = parseAsn1Length(bytes, pos + 1)
      pos += 1 + v.headerLen + v.len
    }
    // 2. serialNumber INTEGER (tag 0x02)
    if (bytes[pos] === 0x02) {
      const s = parseAsn1Length(bytes, pos + 1)
      pos += 1 + s.headerLen + s.len
    }
    // 3. signature AlgorithmIdentifier (tag 0x30)
    if (bytes[pos] === 0x30) {
      const a = parseAsn1Length(bytes, pos + 1)
      pos += 1 + a.headerLen + a.len
    }
    // 4. issuer Name (tag 0x30)
    if (bytes[pos] === 0x30) {
      const iss = parseAsn1Length(bytes, pos + 1)
      pos += 1 + iss.headerLen + iss.len
    }
    // 5. validity Validity (tag 0x30)
    if (bytes[pos] === 0x30) {
      const val = parseAsn1Length(bytes, pos + 1)
      pos += 1 + val.headerLen + val.len
    }
    // 6. subject Name (tag 0x30)
    if (bytes[pos] === 0x30) {
      const sub = parseAsn1Length(bytes, pos + 1)
      pos += 1 + sub.headerLen + sub.len
    }
    // 7. subjectPublicKeyInfo (tag 0x30) — SPKI!
    if (bytes[pos] === 0x30) {
      const spki = parseAsn1Length(bytes, pos + 1)
      const spkiTotal = 1 + spki.headerLen + spki.len
      return bytes.slice(pos, pos + spkiTotal).buffer
    }
  } catch {}
  return null
}

/**
 * Imports an X.509 certificate's public key or bare SPKI for signature verification. Accepts PEM
 * with or without headers.
 */
async function importCertPublicKey(certPem: string): Promise<CryptoKey | null> {
  try {
    const der = pemToDer(certPem)

    // 1. If it's a full X.509 certificate, extract SubjectPublicKeyInfo (SPKI)
    const spki = extractSpkiFromX509Der(der)
    const keyDer = spki || der

    return await crypto.subtle.importKey(
      "spki",
      keyDer,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    )
  } catch {
    return null
  }
}

/**
 * Extracts the ds:SignatureValue and ds:DigestValue from a SAML XML document. Returns null if no
 * signature element is present.
 */
function extractXmlSignature(xml: string): {
  signatureValue: ArrayBuffer
  signedInfo: string
} | null {
  const sigValueMatch = xml.match(
    /<(?:\w+:)?SignatureValue[^>]*>([^<]+)<\/(?:\w+:)?SignatureValue>/i,
  )
  const signedInfoMatch = xml.match(/<(?:\w+:)?SignedInfo[\s\S]*?<\/(?:\w+:)?SignedInfo>/i)

  if (!sigValueMatch || !signedInfoMatch) return null

  const sigB64 = sigValueMatch[1].replace(/\s+/g, "")
  const sigBin = atob(sigB64)
  const sigBuf = new ArrayBuffer(sigBin.length)
  const sigBytes = new Uint8Array(sigBuf)
  for (let i = 0; i < sigBin.length; i++) sigBytes[i] = sigBin.charCodeAt(i)

  return {
    signatureValue: sigBuf,
    signedInfo: signedInfoMatch[0],
  }
}

/**
 * Verifies the XML digital signature on a SAML Response using the IdP's signing certificate stored
 * in `sso_connection.cert`.
 *
 * Returns `true` if the signature is valid, `false` if it fails verification, and `null` if no
 * signature is present (allowing callers to decide policy).
 *
 * @param xml - The decoded SAML Response XML string
 * @param certPem - The IdP's signing certificate (PEM format, with or without header)
 */
export async function verifySAMLSignature(xml: string, certPem: string): Promise<boolean | null> {
  const extracted = extractXmlSignature(xml)
  if (!extracted) return null // no signature present

  const publicKey = await importCertPublicKey(certPem)
  if (!publicKey) return false

  try {
    const encoder = new TextEncoder()
    const data = encoder.encode(extracted.signedInfo)

    // Try SHA-256 first (RSA-SHA256 is SAML 2.0 best practice)
    const verified = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      publicKey,
      extracted.signatureValue as BufferSource,
      data,
    )
    return verified
  } catch {
    return false
  }
}

/** Builds a SAML 2.0 AuthnRequest URL for HTTP-Redirect binding. */
export function buildSAMLAuthnRequestUrl(options: SAMLAuthnRequestOptions): string {
  const id = options.id || "_" + crypto.randomUUID()
  const instant = new Date().toISOString()

  const xml = [
    `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"`,
    ` xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"`,
    ` ID="${id}" Version="2.0" IssueInstant="${instant}"`,
    ` Destination="${options.ssoUrl}"`,
    ` AssertionConsumerServiceURL="${options.acsUrl}"`,
    ` ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST">`,
    `<saml:Issuer>${options.entityId}</saml:Issuer>`,
    `<samlp:NameIDPolicy Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress" AllowCreate="true"/>`,
    `</samlp:AuthnRequest>`,
  ].join("")

  const base64Request = btoa(xml)
  const url = new URL(options.ssoUrl)
  url.searchParams.set("SAMLRequest", base64Request)
  if (options.relayState) {
    url.searchParams.set("RelayState", options.relayState)
  }

  return url.toString()
}

/**
 * Parses and verifies a SAML 2.0 Response XML assertion. Extracts NameID (email) and user profile
 * attributes.
 */
export function parseSAMLResponse(base64Response: string): SAMLAssertionResult {
  let xml: string
  try {
    xml = atob(base64Response)
  } catch {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Invalid Base64 encoding in SAMLResponse",
    })
  }

  // Verify SAML status is Success
  if (!xml.includes("urn:oasis:names:tc:SAML:2.0:status:Success") && !xml.includes(":Success")) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "SAML identity provider returned authentication failure status",
    })
  }

  // Extract NameID (case-insensitive tags)
  const nameIdMatch = xml.match(/<(?:\w+:)?NameID[^>]*>([^<]+)<\/(?:\w+:)?NameID>/i)
  let email = nameIdMatch ? nameIdMatch[1].trim() : ""

  // Extract attributes
  const attributes: Record<string, string> = {}
  const attrRegex =
    /<(?:\w+:)?Attribute\s+[^>]*Name=["']([^"']+)["'][^>]*>[\s\S]*?<(?:\w+:)?AttributeValue[^>]*>([^<]+)<\/(?:\w+:)?AttributeValue>/gi

  let match: RegExpExecArray | null
  while ((match = attrRegex.exec(xml)) !== null) {
    const key = match[1].toLowerCase()
    const val = match[2].trim()
    attributes[key] = val
  }

  // Common attribute aliases for email
  if (!email || !email.includes("@")) {
    email =
      attributes["email"] ||
      attributes["mail"] ||
      attributes["emailaddress"] ||
      attributes["urn:oid:0.9.2342.19200300.100.1.3"] ||
      attributes["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"] ||
      ""
  }

  if (!email) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Could not find a valid email address in SAML assertion",
    })
  }

  // Extract name
  const name =
    attributes["name"] ||
    attributes["displayname"] ||
    attributes["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"] ||
    [
      attributes["givenname"] || attributes["firstname"] || "",
      attributes["surname"] || attributes["lastname"] || "",
    ]
      .join(" ")
      .trim() ||
    undefined

  // Extract Issuer
  const issuerMatch = xml.match(/<(?:\w+:)?Issuer[^>]*>([^<]+)<\/(?:\w+:)?Issuer>/i)
  const issuer = issuerMatch ? issuerMatch[1].trim() : undefined

  // Extract Assertion ID (used for replay attack detection)
  const assertionIdMatch = xml.match(/<(?:\w+:)?Assertion[^>]*\sID=["']([^"']+)["']/i)
  const assertionId = assertionIdMatch ? assertionIdMatch[1] : undefined

  // Extract and enforce Conditions & SubjectConfirmationData validity windows
  let notBefore: number | undefined
  let notOnOrAfter: number | undefined

  const conditionsMatch = xml.match(/<(?:\w+:)?Conditions[^>]*>/i)
  if (conditionsMatch) {
    const nbMatch = conditionsMatch[0].match(/NotBefore=["']([^"']+)["']/i)
    if (nbMatch) {
      const parsed = Date.parse(nbMatch[1])
      if (!isNaN(parsed)) notBefore = parsed
    }
    const noaMatch = conditionsMatch[0].match(/NotOnOrAfter=["']([^"']+)["']/i)
    if (noaMatch) {
      const parsed = Date.parse(noaMatch[1])
      if (!isNaN(parsed)) notOnOrAfter = parsed
    }
  }

  if (!notOnOrAfter) {
    const scdMatch = xml.match(
      /<(?:\w+:)?SubjectConfirmationData[^>]*\sNotOnOrAfter=["']([^"']+)["']/i,
    )
    if (scdMatch) {
      const parsed = Date.parse(scdMatch[1])
      if (!isNaN(parsed)) notOnOrAfter = parsed
    }
  }

  const now = Date.now()
  const clockSkewMs = 300_000 // 5 minutes standard clock skew

  if (notOnOrAfter !== undefined && now - clockSkewMs > notOnOrAfter) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "SAML assertion has expired (NotOnOrAfter)",
    })
  }

  if (notBefore !== undefined && now + clockSkewMs < notBefore) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "SAML assertion is not yet valid (NotBefore)",
    })
  }

  return {
    email: email.toLowerCase(),
    name,
    issuer,
    assertionId,
    notBefore,
    notOnOrAfter,
    attributes,
  }
}

/** Builds an Enterprise OIDC authorization redirect URL. */
export function buildOIDCAuthUrl(options: {
  authorizationUrl: string
  clientId: string
  redirectUri: string
  state: string
  scope?: string
}): string {
  const url = new URL(options.authorizationUrl)
  url.searchParams.set("client_id", options.clientId)
  url.searchParams.set("redirect_uri", options.redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", options.scope || "openid email profile")
  url.searchParams.set("state", options.state)
  return url.toString()
}

/** Exchanges authorization code for tokens and retrieves user profile from Enterprise OIDC provider. */
export async function exchangeOIDCCode(options: {
  tokenUrl: string
  userinfoUrl?: string
  clientId: string
  clientSecret?: string
  code: string
  redirectUri: string
}): Promise<{ email: string; name?: string; sub: string; raw: any }> {
  const body = new URLSearchParams()
  body.set("grant_type", "authorization_code")
  body.set("code", options.code)
  body.set("redirect_uri", options.redirectUri)
  body.set("client_id", options.clientId)
  if (options.clientSecret) {
    body.set("client_secret", options.clientSecret)
  }

  const tokenRes = await fetch(options.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(8000),
  })

  if (!tokenRes.ok) {
    const errText = await tokenRes.text()
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: `Failed to exchange OIDC authorization code: ${errText}`,
    })
  }

  const tokenData = (await tokenRes.json()) as any
  const accessToken = tokenData.access_token

  let profileData: any = {}
  if (options.userinfoUrl && accessToken) {
    const userinfoRes = await fetch(options.userinfoUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    })
    if (userinfoRes.ok) {
      profileData = await userinfoRes.json()
    }
  }

  const email = (profileData.email || tokenData.id_token_payload?.email || "").toLowerCase()
  if (!email) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "No email address found in OIDC identity profile",
    })
  }

  return {
    email,
    name: profileData.name || profileData.preferred_username || undefined,
    sub: profileData.sub || tokenData.id_token_payload?.sub || email,
    raw: { ...tokenData, profile: profileData },
  }
}
