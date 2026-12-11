export default defineCachedEventHandler(
  async () => {
    return {
      message: "Hello from Cloudflare Edge Cache!",
      cachedAt: new Date().toISOString(),
    }
  },
  {
    maxAge: 60,
    name: "demo-cached",
  },
)
