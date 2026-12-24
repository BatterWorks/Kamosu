/** An answer the test lets go when it chooses. */
export function heldBack<T>() {
	let release!: (value: T) => void;
	const answer = new Promise<T>((resolve) => (release = resolve));
	return { answer, release };
}
