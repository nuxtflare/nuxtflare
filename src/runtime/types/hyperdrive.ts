export interface HyperdriveBinding {
  /** The complete connection URI routed through Hyperdrive's global connection pool. */
  readonly connectionString: string
  /** The host of the Hyperdrive proxy server. */
  readonly host: string
  /** The port of the Hyperdrive proxy server. */
  readonly port: number
  /** The database username. */
  readonly user: string
  /** The database password. */
  readonly password: string
  /** The database name. */
  readonly database: string
}

export interface NuxtFlareHyperdrive extends HyperdriveBinding {
  /** Access the raw underlying Cloudflare Hyperdrive binding. */
  raw(bindingName?: string): HyperdriveBinding
}
