import { defineCommand } from "citty"

import { deleteKv } from "./delete.js"
import { get } from "./get.js"
import { list } from "./list.js"
import { namespaces } from "./namespaces.js"
import { set } from "./set.js"

export const kv = defineCommand({
  meta: {
    name: "kv",
    description: "Manage Cloudflare Workers KV key-value storage",
  },
  subCommands: {
    list,
    ls: list,
    get,
    set,
    put: set,
    delete: deleteKv,
    del: deleteKv,
    rm: deleteKv,
    namespaces,
    ns: namespaces,
  },
})
