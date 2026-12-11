export interface SecondaryDatabaseConfig {
  binding?: string
  databaseId?: string
  databaseName?: string
  migrationsDir?: string
  hyperdrive?: boolean
  id?: string
}

export interface DbOptions {
  binding?: string
  databaseId?: string
  autoMigrate?: boolean
  /**
   * Additional zero-config databases (D1 or Hyperdrive).
   *
   * Accepts an array of database names (e.g. `["analytics", "tenants"]`) or a record with custom
   * configuration.
   *
   * Automatically generates wrangler D1 / Hyperdrive bindings and provisions isolated local dev
   * SQLite databases without manual `wrangler.jsonc`.
   *
   * @example
   *   ;```ts
   *   databases: ["analytics", "warehouse"]
   *   ```
   */
  databases?: string[] | Record<string, SecondaryDatabaseConfig>
}
