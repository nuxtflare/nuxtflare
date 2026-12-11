import type { Contact, NewContact } from "#db/d1/schema/contacts"

/**
 * Data access functions for contacts. Automatically auto-imported everywhere in server/ with 100%
 * tree-shaking!
 */
export async function getRecentContacts(limit = 10): Promise<Contact[]> {
  return await db.select().from(schema.contacts).orderBy(desc(schema.contacts.id)).limit(limit)
}

export async function createContact(data: NewContact): Promise<Contact> {
  const [created] = await db.insert(schema.contacts).values(data).returning()
  return created
}
