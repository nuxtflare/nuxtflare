import { describe, expect, it } from "vite-plus/test"

import { parseJsonc } from "../src/utils/jsonc"

describe("parseJsonc", () => {
  it("strips single-line, block comments, and trailing commas while preserving URLs in strings", () => {
    const raw = `{
      // Single-line comment
      "name": "my-worker",
      /* Multi-line
         comment */
      "vars": {
        "API_URL": "https://api.example.com/v1/*keep*/",
        "NOTE": "hello // keep me",
      },
      "routes": [
        { "pattern": "example.com/*", },
      ],
    }`

    expect(parseJsonc(raw)).toEqual({
      name: "my-worker",
      vars: {
        API_URL: "https://api.example.com/v1/*keep*/",
        NOTE: "hello // keep me",
      },
      routes: [{ pattern: "example.com/*" }],
    })
  })
})
