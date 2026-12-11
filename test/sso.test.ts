import { describe, it, expect } from "vite-plus/test"

import { parseSAMLResponse, verifySAMLSignature } from "../src/runtime/server/utils/auth/sso"

describe("SAML parsing and signature verification", () => {
  it("rejects invalid Base64 input in parseSAMLResponse", () => {
    expect(() => parseSAMLResponse("not-valid-base64!!")).toThrow()
  })

  it("extracts NameID and user attributes from valid SAML response XML", () => {
    const xml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
        </samlp:Status>
        <saml:Assertion>
          <saml:Issuer>https://idp.example.com</saml:Issuer>
          <saml:Subject>
            <saml:NameID>user@example.com</saml:NameID>
          </saml:Subject>
          <saml:AttributeStatement>
            <saml:Attribute Name="name">
              <saml:AttributeValue>Jane Doe</saml:AttributeValue>
            </saml:Attribute>
          </saml:AttributeStatement>
        </saml:Assertion>
      </samlp:Response>
    `
    const b64 = Buffer.from(xml).toString("base64")
    const result = parseSAMLResponse(b64)

    expect(result.email).toBe("user@example.com")
    expect(result.name).toBe("Jane Doe")
    expect(result.issuer).toBe("https://idp.example.com")
  })

  it("returns null when verifying an unsigned SAML response", async () => {
    const xml = `<samlp:Response><saml:Assertion/></samlp:Response>`
    const res = await verifySAMLSignature(xml, "fake-cert-pem")
    expect(res).toBeNull()
  })

  it("extracts assertionId, notBefore, and notOnOrAfter and validates valid window", () => {
    const now = Date.now()
    const notBefore = new Date(now - 60_000).toISOString()
    const notOnOrAfter = new Date(now + 300_000).toISOString()

    const xml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
        </samlp:Status>
        <saml:Assertion ID="_assertion_12345">
          <saml:Issuer>https://idp.example.com</saml:Issuer>
          <saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notOnOrAfter}">
            <saml:AudienceRestriction>
              <saml:Audience>https://sp.example.com</saml:Audience>
            </saml:AudienceRestriction>
          </saml:Conditions>
          <saml:Subject>
            <saml:NameID>valid@example.com</saml:NameID>
          </saml:Subject>
        </saml:Assertion>
      </samlp:Response>
    `
    const b64 = Buffer.from(xml).toString("base64")
    const result = parseSAMLResponse(b64)

    expect(result.email).toBe("valid@example.com")
    expect(result.assertionId).toBe("_assertion_12345")
    expect(result.notBefore).toBeDefined()
    expect(result.notOnOrAfter).toBeDefined()
  })

  it("rejects expired SAML assertion past NotOnOrAfter", () => {
    const expiredTime = new Date(Date.now() - 600_000).toISOString() // 10 minutes ago (> 5m clock skew)

    const xml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
        </samlp:Status>
        <saml:Assertion ID="_assertion_expired">
          <saml:Issuer>https://idp.example.com</saml:Issuer>
          <saml:Conditions NotOnOrAfter="${expiredTime}" />
          <saml:Subject>
            <saml:NameID>expired@example.com</saml:NameID>
          </saml:Subject>
        </saml:Assertion>
      </samlp:Response>
    `
    const b64 = Buffer.from(xml).toString("base64")
    expect(() => parseSAMLResponse(b64)).toThrow(/expired/)
  })

  it("rejects future SAML assertion before NotBefore", () => {
    const futureTime = new Date(Date.now() + 600_000).toISOString() // 10 minutes in the future (> 5m clock skew)

    const xml = `
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
        <samlp:Status>
          <samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/>
        </samlp:Status>
        <saml:Assertion ID="_assertion_future">
          <saml:Issuer>https://idp.example.com</saml:Issuer>
          <saml:Conditions NotBefore="${futureTime}" />
          <saml:Subject>
            <saml:NameID>future@example.com</saml:NameID>
          </saml:Subject>
        </saml:Assertion>
      </samlp:Response>
    `
    const b64 = Buffer.from(xml).toString("base64")
    expect(() => parseSAMLResponse(b64)).toThrow(/not yet valid/)
  })
})
