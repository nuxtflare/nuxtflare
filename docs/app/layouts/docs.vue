<script setup lang="ts">
const route = useRoute()

const { data: navigation } = await useAsyncData("navigation", () =>
  queryCollectionNavigation("docs"),
)

const rootNavItems = computed<any[]>(() => {
  const items = navigation.value ?? []
  if (items.length === 1 && items[0]?.path === "/docs" && Array.isArray(items[0].children)) {
    return items[0].children
  }
  return items
})

const DOCS_SECTION_ORDER = [
  "/docs/getting-started",
  "/docs/deploy",
  "/docs/integrations",
  "/docs/ai",
]

function stripChildIcons(items: any[]): any[] {
  return items.map((item) => {
    const copy = { ...item }
    if (copy.children?.length) {
      copy.children = copy.children.map((child: any) => {
        const childCopy = { ...child }
        delete childCopy.icon
        if (childCopy.children?.length) {
          childCopy.children = stripChildIcons(childCopy.children)
        }
        return childCopy
      })
    }
    return copy
  })
}

const sidebarItems = computed(() => {
  if (!rootNavItems.value.length) return []
  const cleanRoute = route.path.replace(/\/+$/, "") || "/"

  // 1. Primitives view (/docs/primitives)
  if (cleanRoute.startsWith("/docs/primitives")) {
    const primitives = rootNavItems.value.find((item) => item.path === "/docs/primitives")
    return stripChildIcons(primitives?.children ?? [])
  }

  // 2. Features view (/docs/features)
  if (cleanRoute.startsWith("/docs/features")) {
    const features = rootNavItems.value.find((item) => item.path === "/docs/features")
    const activeFeature = features?.children?.find(
      (item: any) =>
        item.path &&
        item.path !== "/docs/features" &&
        item.children?.length &&
        (cleanRoute === item.path || cleanRoute.startsWith(item.path + "/")),
    )
    if (activeFeature) {
      return stripChildIcons(activeFeature.children ?? [])
    }
    return stripChildIcons(features?.children ?? [])
  }

  // 3. General Docs view (Getting Started, Deploy, Integrations)
  const filtered = rootNavItems.value
    .filter((item) => item.path !== "/docs/primitives" && item.path !== "/docs/features")
    .map((item) => ({
      ...item,
      type: "group",
    }))
    .sort((a, b) => {
      const idxA = DOCS_SECTION_ORDER.indexOf(a.path || "")
      const idxB = DOCS_SECTION_ORDER.indexOf(b.path || "")
      if (idxA !== -1 && idxB !== -1) return idxA - idxB
      if (idxA !== -1) return -1
      if (idxB !== -1) return 1
      return 0
    })

  return stripChildIcons(filtered)
})

const isFeaturesRoute = computed(() => route.path.startsWith("/docs/features"))

const featuresNavItems = computed(() => {
  const features = rootNavItems.value.find((item) => item.path === "/docs/features")
  const children = features?.children ?? []
  return children
    .filter((item: any) => item.path && item.path !== "/docs/features" && item.children?.length)
    .map((item: any) => ({
      label: item.title,
      icon: item.icon,
      to: item.path,
      active: route.path === item.path || route.path.startsWith(item.path + "/"),
    }))
})
</script>

<template>
  <AppHeader />
  <UDashboardToolbar v-if="isFeaturesRoute && featuresNavItems.length">
    <UNavigationMenu :items="featuresNavItems" class="overflow-x-auto" />
  </UDashboardToolbar>
  <UMain>
    <UContainer>
      <UPage>
        <template #left>
          <UPageAside>
            <UContentNavigation
              :navigation="sidebarItems"
              :collapsible="false"
              highlight
              :ui="{
                linkTrailingBadge: 'font-semibold uppercase',
              }"
            />
          </UPageAside>
        </template>
        <slot />
      </UPage>
    </UContainer>
  </UMain>
</template>
