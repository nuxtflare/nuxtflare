export default defineEventHandler(async () => {
  // Direct auto-imported `db` / `d1` from @cflayer/core via @cflayer/nuxt
  await d1.exec(`
    CREATE TABLE IF NOT EXISTS demo_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `)

  await d1.prepare("INSERT INTO demo_users (name) VALUES (?);").bind(`User ${Date.now()}`).run()

  const users = await d1.prepare("SELECT * FROM demo_users ORDER BY id DESC LIMIT 5;").all()

  return {
    success: true,
    total_returned: users.results.length,
    users: users.results,
  }
})
