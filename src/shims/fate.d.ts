/**
 * Type shims for optional peer dependencies. These packages are installed by the user when they
 * enable `fate: true` in flare config. flare's own tsc compilation uses `skipLibCheck: true` and
 * these stubs to avoid errors.
 */

declare module "@nkzw/fate/server" {
  export function dataView(entity: string): (fields: Record<string, boolean>) => any
  export function list(view: any, options?: Record<string, any>): any
  export function createFateServer(config: {
    context?: (ctx: any) => any
    roots: Record<string, any>
    lists: Record<string, any>
    sources: { getSource: () => any; registry: Map<any, any> }
  }): any
  export function createFateFetchHandler(server: any): (req: Request, event: any) => any
  export type Entity<TView, TTypeName extends string> = any
}

declare module "vue-fate" {
  import type { Plugin } from "vue"

  export function view(): (fields: Record<string, boolean>) => any
  export function createFatePlugin(client: any): Plugin
  export function createClient(options: { transport: any; roots: any; types: any }): any
  export function createHTTPTransport(options: { url: string; fetch?: any }): any
  export function useRequest(view: any, variables?: any): any
  export function useListView(view: any, variables?: any): any
  export function useView(view: any, id: string): any
  export function useFateClient(): any
  export type ViewRef<T = any> = any
}
