export default defineEventHandler(async () => {
  // Direct auto-imported function from flare/db/data/contacts.ts!
  const contacts = await getRecentContacts(5)

  return {
    success: true,
    contacts,
  }
})
