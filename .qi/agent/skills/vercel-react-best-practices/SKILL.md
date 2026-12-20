---
name: vercel-react-best-practices
description: React and Next.js performance optimization guidelines from Vercel Engineering. Use when writing, reviewing, or refactoring React/Next.js code to ensure optimal performance patterns. Triggers on React components, Next.js pages, data fetching, bundle optimization, or performance improvements.
---

# Vercel React Best Practices

Comprehensive performance optimization guide for React and Next.js applications, maintained by Vercel. Contains 62 rules across 8 priority categories.

## When to Apply

Use these guidelines when:
- Writing new React components or Next.js pages
- Implementing data fetching (client or server-side)
- Reviewing code for performance issues
- Refactoring existing React/Next.js code
- Optimizing bundle size or load times

## Rule Categories by Priority

| Priority | Category | Impact | Prefix |
|----------|----------|--------|--------|
| 1 | Eliminating Waterfalls | CRITICAL | `async-` |
| 2 | Bundle Size Optimization | CRITICAL | `bundle-` |
| 3 | Server-Side Performance | HIGH | `server-` |
| 4 | Client-Side Data Fetching | MEDIUM-HIGH | `client-` |
| 5 | Re-render Optimization | MEDIUM | `rerender-` |
| 6 | Rendering Performance | MEDIUM | `rendering-` |
| 7 | JavaScript Performance | LOW-MEDIUM | `js-` |
| 8 | Advanced Patterns | LOW | `advanced-` |

## 1. Eliminating Waterfalls (CRITICAL)

- `async-defer-await` - Move await into branches where actually used
- `async-parallel` - Use Promise.all() for independent operations
- `async-dependencies` - Use better-all for partial dependencies
- `async-api-routes` - Start promises early, await late in API routes
- `async-suspense-boundaries` - Use Suspense to stream content

## 2. Bundle Size Optimization (CRITICAL)

- `bundle-barrel-imports` - Import directly, avoid barrel files
- `bundle-dynamic-imports` - Use next/dynamic for heavy components
- `bundle-defer-third-party` - Load analytics/logging after hydration
- `bundle-conditional` - Load modules only when feature is activated
- `bundle-preload` - Preload on hover/focus for perceived speed

## 3. Server-Side Performance (HIGH)

- `server-auth-actions` - Authenticate server actions like API routes
- `server-cache-react` - Use React.cache() for per-request deduplication
- `server-cache-lru` - Use LRU cache for cross-request caching
- `server-dedup-props` - Avoid duplicate serialization in RSC props
- `server-hoist-static-io` - Hoist static I/O (fonts, logos) to module level

## 4. Client-Side Data Fetching (MEDIUM-HIGH)

- `client-suspense` - Use Suspense for data fetching
- `client-cache` - Cache responses with SWR or React Query
- `client-dehydrate` - Dehydrate server data for hydration
- `client-stream` - Stream data with streaming APIs
- `client-pagination` - Implement cursor-based pagination

## 5. Re-render Optimization (MEDIUM)

- `rerender-memo` - Use React.memo for pure components
- `rerender-usecallback` - Memoize callbacks with useCallback
- `rerender-useeffect` - Clean up effects properly
- `rerender-lazy` - Use lazy loading for components
- `rerender-suspense` - Use Suspense for lazy-loaded components

## 6. Rendering Performance (MEDIUM)

- `rendering-virtualized` - Use virtualized lists for large datasets
- `rendering-canvas` - Use canvas for complex graphics
- `rendering-webworker` - Offload heavy computation to web workers
- `rendering-optimized-images` - Use next/image with proper sizing
- `rendering-avoid-repaint` - Minimize layout thrashing

## 7. JavaScript Performance (LOW-MEDIUM)

- `js-debounce` - Debounce expensive operations
- `js-throttle` - Throttle frequent events
- `js-memoize` - Memoize expensive calculations
- `js-avoid-global` - Avoid global variables
- `js-avoid-math` - Avoid expensive math in loops

## 8. Advanced Patterns (LOW)

- `advanced-suspense` - Use suspense for data-driven UI
- `advanced-dynamic-import` - Load code splitting strategically
- `advanced-concurrent-mode` - Use concurrent features where supported
- `advanced-server-components` - Use Server Components where possible
- `advanced-edge-runtime` - Deploy to edge runtime for performance

## Quick Reference Examples

```tsx
// Bundle optimization
const HeavyComponent = dynamic(() => import('./Heavy'), { ssr: false });

// Waterfall elimination
const [data1, data2] = await Promise.all([fetchA(), fetchB()]);

// Server optimization
export async function authAction({ request }) {
  const user = await authenticate(request);
  return { user };
}

// Client data fetching
const { data } = useSWR('/api/data', fetcher);
```

## Implementation Checklist

1. Run bundle analyzer (`next build --analyze`)
2. Check for waterfall patterns in network tab
3. Verify bundle size reduction after changes
4. Test performance on real devices (not just Lighthouse)
5. Update CI metrics if applicable

## Skill trigger context

This skill triggers when:

- Writing, reviewing, or refactoring React components or Next.js pages
- Implementing data fetching (client-side or server-side)
- Optimizing bundle size or load times
- Reviewing performance improvements in React/Next.js code
- Adding new features involving React hooks, RSC props, or dynamic imports

When the above patterns are detected, the system should reference this skill for the correct performance optimization guidelines and priority-category rules.