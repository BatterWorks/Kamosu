/** The browser's caches, for a test. */

/**
 * A CacheStorage holding what it was given, keyed by URL as a browser's is.
 * `phone.refuses` says which writes it turns down, by cache and URL, as a real
 * Chrome does once full: the write throws, the old copy stays, and opening,
 * reading and deleting still work (#986).
 */
export function fakeCaches(origin = location.origin) {
	const stores = new Map<string, Map<string, Response>>();
	const phone: { refuses: (cache: string, url: string) => boolean; diskFull: boolean } = {
		refuses: () => false,
		diskFull: false,
	};
	const keyOf = (request: RequestInfo | URL) =>
		new URL(
			typeof request === 'string' ? request : request instanceof URL ? request.href : request.url,
			origin,
		).href;
	const open = async (name: string) => {
		if (!stores.has(name)) stores.set(name, new Map());
		const store = stores.get(name)!;
		return {
			match: async (request: RequestInfo | URL) => store.get(keyOf(request))?.clone(),
			matchAll: async () => [...store.values()].map((kept) => kept.clone()),
			put: async (request: RequestInfo | URL, response: Response) => {
				if (phone.refuses(name, keyOf(request))) {
					throw new DOMException('Quota exceeded.', 'QuotaExceededError');
				}
				store.set(keyOf(request), response.clone());
			},
			keys: async () => [...store.keys()].map((url) => new Request(url)),
			delete: async (request: RequestInfo | URL) => store.delete(keyOf(request)),
		} as unknown as Cache;
	};
	return {
		stores,
		phone,
		caches: {
			open,
			match: async (request: RequestInfo | URL, options?: { cacheName?: string }) =>
				stores
					.get(options?.cacheName ?? '')
					?.get(keyOf(request))
					?.clone(),
			has: async (name: string) => stores.has(name),
			// With the disk itself full, a cache holding anything is left as it is.
			delete: async (name: string) =>
				!(phone.diskFull && stores.get(name)?.size) && stores.delete(name),
		} as unknown as CacheStorage,
	};
}
