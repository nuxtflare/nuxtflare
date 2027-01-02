/**
 * NuxtFlare VAPID Web Push helper — RFC 8292 & RFC 8291 Uses only native crypto.subtle (zero
 * external dependencies).
 */

// ── Helpers ──────────────────────────────────────────────────────────────────

function base64UrlEncode(buffer: ArrayBuffer | ArrayBufferView): string {
  const bytes = new Uint8Array(
    "buffer" in buffer ? buffer.buffer : buffer,
    "byteOffset" in buffer ? buffer.byteOffset : 0,
    buffer.byteLength,
  )
  let str = ""
  for (const byte of bytes) str += String.fromCharCode(byte)
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "")
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/")
  const pad = padded.length % 4 === 0 ? 0 : 4 - (padded.length % 4)
  const b64 = padded + "=".repeat(pad)
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function concatBuffers(...buffers: Array<ArrayBuffer | Uint8Array>): Uint8Array {
  const views = buffers.map((b) => (b instanceof Uint8Array ? b : new Uint8Array(b)))
  const totalLen = views.reduce((s, v) => s + v.byteLength, 0)
  const out = new Uint8Array(totalLen)
  let offset = 0
  for (const v of views) {
    out.set(v, offset)
    offset += v.byteLength
  }
  return out
}

function encodeUint16BE(n: number): Uint8Array {
  return new Uint8Array([(n >> 8) & 0xff, n & 0xff])
}

// ── Key Generation ─────────────────────────────────────────────────────────

/** Generate a new VAPID P-256 key pair. Returns base64url-encoded public and private keys. */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const keyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveKey",
    "deriveBits",
  ])

  // Export public key as raw 65-byte uncompressed point
  const publicKeyRaw = await crypto.subtle.exportKey("raw", keyPair.publicKey)
  // Export private key as JWK so we get the exact 32-byte scalar `d`
  // (in PKCS8 DER for P-256 the trailing bytes are the public key, not `d`).
  const privateJwk = (await crypto.subtle.exportKey("jwk", keyPair.privateKey)) as JsonWebKey
  if (!privateJwk.d) {
    throw new Error("[flare/vapid] Failed to export VAPID private key scalar")
  }

  return {
    publicKey: base64UrlEncode(publicKeyRaw),
    privateKey: privateJwk.d,
  }
}

// ── VAPID JWT Header ───────────────────────────────────────────────────────

/**
 * Build a RFC 8292 VAPID Authorization header value.
 *
 * @param endpoint Push subscription endpoint URL
 * @param subject VAPID contact URI (mailto: or https:)
 * @param publicKey Base64url VAPID public key
 * @param privateKey Base64url VAPID private key (raw 32-byte scalar)
 */
export async function signVapidHeader(
  endpoint: string,
  subject: string,
  publicKey: string,
  privateKey: string,
): Promise<string> {
  const origin = new URL(endpoint).origin
  const expiry = Math.floor(Date.now() / 1000) + 12 * 3600 // 12 hours

  const header = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })),
  )
  const payload = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify({ aud: origin, exp: expiry, sub: subject })),
  )
  const signingInput = `${header}.${payload}`

  // Import private key via JWK (clean, zero ASN.1/DER bugs in both Node & Workers)
  const privateKeyBytes = base64UrlDecode(privateKey)
  const publicKeyBytes = base64UrlDecode(publicKey)
  if (privateKeyBytes.length !== 32 || publicKeyBytes.length !== 65 || publicKeyBytes[0] !== 0x04) {
    throw new Error("[flare/vapid] Invalid VAPID P-256 key lengths")
  }

  const signingKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: base64UrlEncode(privateKeyBytes),
      x: base64UrlEncode(publicKeyBytes.subarray(1, 33)),
      y: base64UrlEncode(publicKeyBytes.subarray(33, 65)),
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  )

  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    new TextEncoder().encode(signingInput) as any,
  )

  const jwtToken = `${signingInput}.${base64UrlEncode(signature)}`

  return `vapid t=${jwtToken}, k=${publicKey}`
}

// ── Message Encryption (RFC 8291) ─────────────────────────────────────────

/**
 * Encrypt a Web Push payload using ECDH + HKDF + AES-128-GCM. Returns the encrypted body and
 * required headers.
 */
export async function encryptWebPushPayload(
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string | object,
): Promise<{ body: Uint8Array; headers: Record<string, string> }> {
  const plaintext = typeof payload === "string" ? payload : JSON.stringify(payload)
  const plaintextBytes = new TextEncoder().encode(plaintext)

  // Recipient (subscription) public key
  const receiverPublicKeyBytes = base64UrlDecode(subscription.keys.p256dh)
  const authSecret = base64UrlDecode(subscription.keys.auth)

  // Generate ephemeral sender key pair
  const senderKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )
  const senderPublicKeyRaw = await crypto.subtle.exportKey("raw", senderKeyPair.publicKey)
  const senderPublicKey = new Uint8Array(senderPublicKeyRaw)

  // Import receiver public key
  const receiverPublicKey = await crypto.subtle.importKey(
    "raw",
    receiverPublicKeyBytes as any,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  )

  // ECDH shared secret
  const sharedSecretBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: receiverPublicKey },
    senderKeyPair.privateKey,
    256,
  )
  const sharedSecret = new Uint8Array(sharedSecretBits)

  // salt: 16 random bytes
  const salt = crypto.getRandomValues(new Uint8Array(16))

  // PRK via HKDF-SHA256 (draft-ietf-webpush-encryption: info is strictly "Content-Encoding: auth\0")
  const prk = await hkdf(
    authSecret,
    sharedSecret,
    new TextEncoder().encode("Content-Encoding: auth\0"),
    32,
  )

  // Content encryption key (requires "P-256\0" context label per draft-ietf-httpbis-encryption-encoding)
  const cek = await hkdf(
    salt,
    prk,
    buildInfo("aesgcm", receiverPublicKeyBytes, senderPublicKey),
    16,
  )

  // Nonce
  const nonce = await hkdf(
    salt,
    prk,
    buildInfo("nonce", receiverPublicKeyBytes, senderPublicKey),
    12,
  )

  // Encrypt with AES-128-GCM
  const encryptKey = await crypto.subtle.importKey("raw", cek as any, { name: "AES-GCM" }, false, [
    "encrypt",
  ])

  // Pad plaintext: 2-byte big-endian length prefix + padding
  const paddingLength = 0
  const paddedContent = concatBuffers(
    encodeUint16BE(paddingLength),
    new Uint8Array(paddingLength),
    plaintextBytes,
  )

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce as any },
    encryptKey,
    paddedContent as any,
  )

  // Build Crypto-Key and Encryption headers
  const cryptoKey = `dh=${base64UrlEncode(senderPublicKeyRaw)}`
  const encryptionHeader = `salt=${base64UrlEncode(salt.buffer as ArrayBuffer)}`

  return {
    body: new Uint8Array(ciphertext),
    headers: {
      "Content-Encoding": "aesgcm",
      "Crypto-Key": cryptoKey,
      Encryption: encryptionHeader,
      "Content-Type": "application/octet-stream",
    },
  }
}

// ── HKDF helper ──────────────────────────────────────────────────────────

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const saltKey = await crypto.subtle.importKey(
    "raw",
    salt as any,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const prk = new Uint8Array(await crypto.subtle.sign("HMAC", saltKey, ikm as any))

  const prkKey = await crypto.subtle.importKey(
    "raw",
    prk as any,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const counter = new Uint8Array([1])
  const okm = new Uint8Array(
    await crypto.subtle.sign("HMAC", prkKey, concatBuffers(info, counter) as any),
  )
  return okm.slice(0, length)
}

function buildInfo(type: string, receiverKey: Uint8Array, senderKey: Uint8Array): Uint8Array {
  const label = new TextEncoder().encode(`Content-Encoding: ${type}\0P-256\0`)
  return concatBuffers(
    label,
    encodeUint16BE(receiverKey.length),
    receiverKey,
    encodeUint16BE(senderKey.length),
    senderKey,
  )
}
