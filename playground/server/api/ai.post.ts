export default defineEventHandler(async (event) => {
  const body = await readBody(event)

  const response = await ai.run("@cf/meta/llama-3.1-8b-instruct", {
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: body?.prompt || "Hello!" },
    ],
  })

  return response
})
