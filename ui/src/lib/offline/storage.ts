/**
 * Keeping something on a phone that may have no storage left (#986).
 *
 * A browser may refuse any of this, and none of it may cost the answer that was
 * to be kept, so nothing here throws: it says whether the thing is kept.
 *
 * What a full Chrome does was measured (version 159, recorded on #986). Out of
 * its share of the disk, it refuses every `put`, over an old copy too, and
 * leaves that copy where it was; `open`, `match` and `delete` still work. With
 * the disk itself full, the refused `put` takes the old copy with it, under
 * another error's name. So a refusal is never told by its name, and what stands
 * after one is looked at, not assumed.
 */

/** The cache of this name, or none where the browser refuses it. */
export async function opened(storage: CacheStorage, name: string): Promise<Cache | undefined> {
	try {
		return await storage.open(name);
	} catch {
		return undefined;
	}
}

/** What is kept there, or nothing, as when the browser refuses to look. */
export async function found(
	store: Cache | undefined,
	key: RequestInfo,
): Promise<Response | undefined> {
	try {
		return await store?.match(key);
	} catch {
		return undefined;
	}
}

async function put(store: Cache, key: RequestInfo, response: Response): Promise<boolean> {
	try {
		await store.put(key, response);
		return true;
	} catch {
		return false;
	}
}

async function sameBody(one: Response, other: Response): Promise<boolean> {
	const [a, b] = await Promise.all(
		[one, other].map(async (each) => new Uint8Array(await each.arrayBuffer())),
	);
	return a.length === b.length && a.every((byte, at) => byte === b[at]);
}

/**
 * Keep this response in place of what stands there, and say whether what now
 * stands holds the same. Refused, a copy that says the same stays. One that
 * differs goes, and this is tried once more in the room it leaves. `false`
 * means that nothing is kept there any more.
 */
export async function keepCopy(
	store: Cache | undefined,
	key: RequestInfo,
	response: Response,
): Promise<boolean> {
	if (!store) return false;
	const [again, toCompare] = [response.clone(), response.clone()];
	if (await put(store, key, response)) return true;
	const standing = await found(store, key);
	if (!standing) return false;
	try {
		if (await sameBody(standing, toCompare)) return true;
		await store.delete(key);
	} catch {
		// Not to be read or taken out. The second try below is what is left.
	}
	return put(store, key, again);
}
