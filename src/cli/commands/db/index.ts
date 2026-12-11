import { defineCommand } from "citty"

import { cleanCommand } from "./clean.js"
import { create } from "./create.js"
import { deleteDb } from "./delete.js"
import { diff } from "./diff.js"
import { generate } from "./generate.js"
import { list } from "./list.js"
import { migrate } from "./migrate.js"
import { push } from "./push.js"
import { rollback } from "./rollback.js"
import { seedCommand } from "./seed.js"

export const db = defineCommand({
  meta: {
    name: "db",
    description: "Manage Cloudflare D1 database, Drizzle ORM migrations, and seeding",
  },
  subCommands: {
    list,
    ls: list,
    create,
    delete: deleteDb,
    drop: deleteDb,
    diff,
    generate,
    migrate,
    push,
    rollback,
    seed: seedCommand,
    clean: cleanCommand,
    reset: cleanCommand,
  },
})
