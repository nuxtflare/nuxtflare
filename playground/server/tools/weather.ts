/**
 * Zero-config tool demo: server/tools/weather.ts
 *
 * This file is auto-discovered by flare and registered in the global tool registry. Any agent can
 * access it via `listGlobalTools()`.
 *
 * No manual registration needed — just define and export.
 */

export const getWeather = defineTool({
  name: "getWeather",
  description: "Get the current weather for a given city",
  parameters: {
    type: "object",
    properties: {
      city: {
        type: "string",
        description: "City name, e.g. 'London' or 'Tokyo'",
      },
      units: {
        type: "string",
        enum: ["metric", "imperial"],
        description: "Temperature units (default: metric)",
      },
    },
    required: ["city"],
  },
  async execute({ city, units = "metric" }: { city: string; units?: string }) {
    // In production, call a real weather API here.
    // This is a stub that returns mock data for the playground.
    const temp = units === "imperial" ? "72°F" : "22°C"
    return {
      city,
      temperature: temp,
      condition: "Partly cloudy",
      humidity: "58%",
      wind: "12 km/h NW",
      units,
    }
  },
})

export const geocode = defineTool({
  name: "geocode",
  description: "Convert a city name to latitude/longitude coordinates",
  parameters: {
    type: "object",
    properties: {
      city: {
        type: "string",
        description: "City name to geocode",
      },
    },
    required: ["city"],
  },
  async execute({ city }: { city: string }) {
    // Stub — returns mock coordinates
    const coords: Record<string, { lat: number; lon: number }> = {
      london: { lat: 51.5074, lon: -0.1278 },
      tokyo: { lat: 35.6762, lon: 139.6503 },
      "new york": { lat: 40.7128, lon: -74.006 },
    }
    const key = city.toLowerCase()
    return coords[key] ?? { lat: 0, lon: 0, note: "Unknown city — using 0,0" }
  },
})
