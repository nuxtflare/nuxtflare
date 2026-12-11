<script lang="ts" setup>
import { useAuth } from "../composables/auth"
const { loggedIn, ready } = useAuth()
</script>

<template>
  <template v-if="ready && !loggedIn">
    <slot />
  </template>
  <template v-else-if="!ready">
    <slot name="fallback" />
  </template>
</template>
