/** The browser's caches, for a test. */

/** A CacheStorage holding what it was given, keyed by URL as a browser's is. */
export function fakeCaches(origin = location.origin) {
	const stores = new Map<string, Map<string, Response>>();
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
			put: async (request: RequestInfo | URL, response: Response) => {
				store.set(keyOf(request), response.clone());
			},
			keys: async () => [...store.keys()].map((url) => new Request(url)),
			delete: async (request: RequestInfo | URL) => store.delete(keyOf(request)),
		} as unknown as Cache;
	};
	return {
		stores,
		caches: {
			open,
			delete: async (name: string) => stores.delete(name),
		} as unknown as CacheStorage,
	};
}
