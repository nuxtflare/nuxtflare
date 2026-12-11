export default defineEventHandler(async () => {
  return {
    status: "ok",
    hasBinding: Boolean(browser.binding),
  }
})
