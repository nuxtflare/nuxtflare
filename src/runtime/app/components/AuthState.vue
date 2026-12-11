<script setup lang="ts">
import { useUserSession } from "../composables/auth"

const { loggedIn, user, session, ready } = useUserSession()
</script>

<template>
  <slot v-if="ready" :logged-in="loggedIn" :user="user" :session="session" />
  <slot v-else name="placeholder" />
</template>
