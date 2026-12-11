#!/usr/bin/env node
import { defineCommand, runMain } from "citty"

import { version } from "../../package.json" with { type: "json" }
import { addCommand } from "./commands/add.js"
import { cloud } from "./commands/cloud.js"
import { generate } from "./commands/db/generate.js"
import { db } from "./commands/db/index.js"
import { migrate } from "./commands/db/migrate.js"
import { push } from "./commands/db/push.js"
import { deleteCommand } from "./commands/delete.js"
import { deploy } from "./commands/deploy.js"
import { doctor } from "./commands/doctor.js"
import { kv } from "./commands/kv/index.js"
import { listCommand } from "./commands/list.js"
import { login, logout, whoami } from "./commands/login.js"
import { logs } from "./commands/logs.js"
import { secret } from "./commands/secret.js"
import { storage } from "./commands/storage/index.js"
import { task } from "./commands/task.js"
import { testCommand } from "./commands/test.js"
import { tunnel } from "./commands/tunnel.js"

const ALIASES: Record<string, string> = {
  d1: "db",
  destroy: "delete",
  ls: "list",
  workers: "list",
  tail: "logs",
  tun: "tunnel",
  tasks: "task",
  secrets: "secret",
  blob: "storage",
  r2: "storage",
}

// Normalize common CLI aliases so they work seamlessly without polluting --help
const invokedCmd = process.argv[2]
if (invokedCmd && ALIASES[invokedCmd]) {
  process.argv[2] = ALIASES[invokedCmd]
}

const main = defineCommand({
  meta: {
    name: "nf",
    version,
    description: "Cloudflare-native powerhouse module for Nuxt",
  },
  subCommands: {
    add: addCommand,
    cloud,
    db,
    kv,
    storage,
    deploy,
    delete: deleteCommand,
    logs,
    list: listCommand,
    secret,
    task,
    tunnel,
    test: testCommand,
    doctor,
    login,
    logout,
    whoami,
    // Database shortcuts
    push,
    migrate,
    generate,
  },
})

void runMain(main)
