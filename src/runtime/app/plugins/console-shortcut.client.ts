import { defineNuxtPlugin, useRouter } from "nuxt/app"

const CONSOLE_PATH = "/_flare/console"

export default defineNuxtPlugin(() => {
  if (typeof window === "undefined") return

  const router = useRouter()

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.shiftKey || !e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key.toLowerCase() !== "c") return

    const target = e.target as HTMLElement | null
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return
    }

    e.preventDefault()
    if (router.currentRoute.value.path.startsWith(CONSOLE_PATH)) {
      router.back()
    } else {
      router.push(CONSOLE_PATH)
    }
  }

  const prevCleanup = (window as unknown as { __flareConsoleShortcutCleanup?: () => void })
    .__flareConsoleShortcutCleanup
  if (typeof prevCleanup === "function") {
    prevCleanup()
  }

  window.addEventListener("keydown", onKeyDown)
  const cleanup = () => window.removeEventListener("keydown", onKeyDown)
  ;(
    window as unknown as { __flareConsoleShortcutCleanup?: () => void }
  ).__flareConsoleShortcutCleanup = cleanup

  const hot = (import.meta as unknown as { hot?: { dispose: (cb: () => void) => void } }).hot
  if (hot) {
    hot.dispose(cleanup)
  }
})
