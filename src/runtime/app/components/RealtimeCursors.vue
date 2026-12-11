<script lang="ts" setup>
import { computed, onMounted, onScopeDispose } from "vue"

import { usePresence } from "../composables/realtime"

interface Props {
  room: string
  container?: string | null
}

const props = withDefaults(defineProps<Props>(), {
  container: null,
})

const { peers, onCursorMove, updatePresence } = usePresence(props.room)

const colors = [
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#ec4899", // pink
  "#6366f1", // indigo
  "#14b8a6", // teal
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ef4444", // rose
]

function getCursorColor(id: string) {
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i)
    hash = Math.trunc(hash)
  }
  return colors[Math.abs(hash) % colors.length]
}

const activeCursors = computed(() => {
  return (peers.value || [])
    .filter(
      (p: any) =>
        p.presence?.cursor &&
        typeof p.presence.cursor.x === "number" &&
        typeof p.presence.cursor.y === "number",
    )
    .map((p: any) => ({
      id: p.id,
      name: p.name || "Anonymous",
      x: p.presence.cursor.x,
      y: p.presence.cursor.y,
      color: getCursorColor(p.id),
    }))
})

function handlePointerMove(e: PointerEvent | MouseEvent) {
  let x = e.clientX
  let y = e.clientY

  if (props.container && typeof document !== "undefined") {
    const el = document.querySelector(props.container)
    if (el) {
      const rect = el.getBoundingClientRect()
      x = e.clientX - rect.left
      y = e.clientY - rect.top
    }
  }

  onCursorMove({ clientX: x, clientY: y })
}

function handlePointerLeave() {
  updatePresence({ cursor: null } as any)
}

onMounted(() => {
  if (typeof window === "undefined") return

  const target =
    props.container && typeof document !== "undefined"
      ? (document.querySelector(props.container) as HTMLElement) || window
      : window

  target.addEventListener("pointermove", handlePointerMove as any, {
    passive: true,
  })
  target.addEventListener("pointerleave", handlePointerLeave as any)
})

onScopeDispose(() => {
  if (typeof window === "undefined") return

  const target =
    props.container && typeof document !== "undefined"
      ? (document.querySelector(props.container) as HTMLElement) || window
      : window

  target.removeEventListener("pointermove", handlePointerMove as any)
  target.removeEventListener("pointerleave", handlePointerLeave as any)
})
</script>

<template>
  <div
    class="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    :class="container ? 'absolute' : 'fixed'"
  >
    <div
      v-for="cursor in activeCursors"
      :key="cursor.id"
      class="absolute left-0 top-0 will-change-transform"
      :style="{
        transform: `translate3d(${cursor.x}px, ${cursor.y}px, 0)`,
        transition: 'transform 80ms cubic-bezier(0.16, 1, 0.3, 1)',
      }"
    >
      <!-- Cursor SVG Pointer -->
      <svg
        class="h-5 w-5 drop-shadow-md"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M5.65376 12.3673H5.46026L5.31717 12.4976L0.500002 16.8829L0.500002 1.19841L11.7841 12.3673H5.65376Z"
          :fill="cursor.color"
          stroke="white"
          stroke-width="1.5"
        />
      </svg>

      <!-- Cursor Name Tag -->
      <div
        class="ml-3 mt-1 inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold text-white shadow"
        :style="{ backgroundColor: cursor.color }"
      >
        {{ cursor.name }}
      </div>
    </div>
  </div>
</template>
