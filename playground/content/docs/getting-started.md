---
title: "Getting Started"
description: "Learn how to get started with NuxtFlare in minutes."
---

# Getting Started

Welcome to the NuxtFlare playground docs.

## Installation

```bash
vp add flare
```

## Configuration

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["nuxtflare"],
  flare: {
    db: true,
    auth: true,
  },
})
```
