import "server-only"
import { NextRequest, NextResponse } from "next/server"
import { Middleware, APIHandler, APIContext } from "@raburski/next-api-middleware"

interface CacheEntry {
	body: string
	status: number
	statusText: string
	headers: Record<string, string>
	timestamp: number
}

/**
 * In-memory cache service for Next.js API responses.
 * Provides TTL-based expiration, key-based and pattern-based invalidation.
 */
export class CacheService {
	private cache: Map<string, CacheEntry> = new Map()
	private ttl: number = 1000 * 60 * 60 // 1 hour default TTL

	constructor(ttl?: number) {
		if (ttl) {
			this.ttl = ttl
		}
	}

	/**
	 * Get a cached response by key.
	 * Returns null if the key doesn't exist or has expired.
	 */
	get(key: string): NextResponse | null {
		const entry = this.cache.get(key)
		
		if (!entry) {
			return null
		}

		// Check if entry has expired
		const now = Date.now()
		if (now - entry.timestamp > this.ttl) {
			this.cache.delete(key)
			return null
		}

		// Create a fresh NextResponse from cached data
		return new NextResponse(entry.body, {
			status: entry.status,
			statusText: entry.statusText,
			headers: entry.headers
		})
	}

	/**
	 * Store a response in the cache.
	 * The response body is read and stored as plain data to allow reuse.
	 */
	async set(key: string, response: NextResponse): Promise<CacheEntry> {
		// Read the response body and store as plain data
		const body = await response.text()
		
		// Convert headers to a plain object
		const headers: Record<string, string> = {}
		response.headers.forEach((value, key) => {
			headers[key] = value
		})
		
		const entry: CacheEntry = {
			body,
			status: response.status,
			statusText: response.statusText,
			headers,
			timestamp: Date.now()
		}
		
		this.cache.set(key, entry)
		
		// Return the entry so caller can create a fresh response
		return entry
	}

	/**
	 * Invalidate a specific cache key.
	 */
	invalidate(key: string): void {
		this.cache.delete(key)
	}

	/**
	 * Invalidate all cache keys matching a pattern.
	 * @param pattern - Regular expression pattern to match against cache keys
	 */
	invalidatePattern(pattern: string): void {
		const regex = new RegExp(pattern)
		for (const key of this.cache.keys()) {
			if (regex.test(key)) {
				this.cache.delete(key)
			}
		}
	}

	/**
	 * Clear all cached entries.
	 */
	clear(): void {
		this.cache.clear()
	}

	/**
	 * Get cache statistics.
	 */
	getStats() {
		return {
			size: this.cache.size,
			keys: Array.from(this.cache.keys())
		}
	}
}

/**
 * Global cache service instance with default TTL (1 hour).
 */
export const cacheService = new CacheService()

/**
 * Create a cache middleware that can be used with compose.
 * 
 * @param getCacheKey - Function that generates a cache key from the request. Return null to skip caching.
 * @returns Middleware function
 * 
 * @example
 * ```typescript
 * import { withCache } from "@raburski/next-api-inmemory-cache"
 * 
 * const handler: APIHandler = async (request, context) => {
 *   const data = await fetchExpensiveData()
 *   return NextResponse.json(data)
 * }
 * 
 * export const GET = withCache((req) => `my-cache-key`)(handler)
 * ```
 */
export const withCache = (getCacheKey: (request: NextRequest) => string | null): Middleware => {
	return <T = any>(handler: APIHandler<T>): APIHandler<T> => {
		return async (request: NextRequest, context: APIContext<T>) => {
			const cacheKey = getCacheKey(request)
			
			// If no cache key, skip caching
			if (!cacheKey) {
				return handler(request, context)
			}

			// Try to get from cache
			const cachedResponse = cacheService.get(cacheKey)
			if (cachedResponse) {
				return cachedResponse
			}

			// Execute handler
			const response = await handler(request, context)

			// Cache successful responses only
			if (response.status === 200) {
				// Store in cache and get the cached entry
				const entry = await cacheService.set(cacheKey, response)
				
				// Return a fresh response from the cached entry
				return new NextResponse(entry.body, {
					status: entry.status,
					statusText: entry.statusText,
					headers: entry.headers
				})
			}

			return response
		}
	}
}

