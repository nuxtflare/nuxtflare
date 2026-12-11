import { defineCommand } from "citty"

import { buckets } from "./buckets.js"
import { deleteStorage } from "./delete.js"
import { download } from "./download.js"
import { list } from "./list.js"
import { upload } from "./upload.js"

export const storage = defineCommand({
  meta: {
    name: "storage",
    description: "Manage Cloudflare R2 / Blob object storage",
  },
  subCommands: {
    list,
    ls: list,
    upload,
    put: upload,
    download,
    get: download,
    delete: deleteStorage,
    del: deleteStorage,
    rm: deleteStorage,
    buckets,
  },
})
