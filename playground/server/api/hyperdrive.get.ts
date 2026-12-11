export default defineEventHandler(() => {
  // Access pooled connection string from auto-imported `hyperdrive`
  return {
    connectionString: hyperdrive.connectionString,
    host: hyperdrive.host,
    port: hyperdrive.port,
    database: hyperdrive.database,
  }
})
