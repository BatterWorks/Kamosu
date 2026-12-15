/**
 * What the phone keeps, and under which name (#76, ADR 0013).
 *
 * Shared by the service worker, which fills these caches, and the app, which
 * looks in them — to say how old a kept recipe is, and to know what the library
 * fill still owes. One module, so the two can never disagree about a key.
 */

import { READS, type OperationName } from '#lib/api/catalogue.js';

/** Every Operation answer the phone keeps. Emptied whenever the Session changes. */
export const READS_CACHE = 'kamosu-reads';
/**
 * Display Copies. A Photograph is known by its contents (ADR 0017), so these
 * never go stale — but they are a Session's as much as its reads, and go with it.
 */
export const PHOTOGRAPHS_CACHE = 'kamosu-photographs';
/** The stylesheet, fonts and icons the binary serves beside the app. */
export const ASSETS_CACHE = 'kamosu-assets';
/**
 * The worker's own notes, kept apart from what it answers with: a browser
 * stops an idle worker within a minute, and what it remembers in memory goes
 * with it.
 */
export const NOTES_CACHE = 'kamosu-notes';
/** The header a kept answer carries: when it was kept, in milliseconds. */
export const KEPT_HEADER = 'x-kamosu-kept';

/**
 * How a read is answered.
 *
 * - `phone-first`: from the phone at once, refreshed behind. What makes opening
 *   Kamosu instant, and what nearly every read is.
 * - `server-first`: from the server, the phone only when there is none. For a
 *   read whose whole value is being current.
 * - `never`: straight through, never kept.
 */
export type Policy = 'phone-first' | 'server-first' | 'never';

/**
 * The reads that are not phone-first, each for a reason. Everything else the
 * Catalogue declares a read (`READS`) is phone-first; every write goes straight
 * to the server and is never replayed, which is the whole of ADR 0013's line.
 */
const EXCEPTIONS: Partial<Record<OperationName, Policy>> = {
	// Asked over and over while a Job runs. A kept answer is a progress bar
	// that never moves.
	get_job: 'never',
	list_jobs: 'never',
	// Whether an agent's Job stands on a recipe (#268). It waits, is taken
	// and ends without this phone doing anything, so a kept answer would name
	// a Job that ended an hour ago.
	get_recipe_job: 'never',
	// Whether a recipe can be read again (#272). It turns on a Runner Key
	// minted or revoked, and on who writes the Cookbook now, all elsewhere.
	can_read_recipe_again: 'never',
	// A whole recipe as a zip, asked for once to be saved somewhere else.
	export_bundle: 'never',
	// Where the cook is. With two devices, the last one moved on is where the
	// cook is (ADR 0010), so an old answer would put them back a step.
	get_current_attempt: 'server-first',
	// What has been brought in (#108). Its whole value is being current, and a
	// kept answer is wrong in both directions at the moments it is read: the
	// import you just ran is missing, and a ledger you have just forgotten is
	// still counted beside the very sentence saying it is gone. Found in live
	// acceptance, where a new source did not appear until the second load.
	list_imports: 'server-first',
	// Everything sent to the agent (#463), for the same reason: a kept
	// answer misses the send from the phone's Share menu it is opened to
	// find, and shows a row waiting that ended long ago. Offline, the list
	// last read is still worth reading.
	list_agent_jobs: 'server-first',
	// An older Version against the recipe as it stands (#211). A line written
	// back from it is saved as the whole recipe, built from the newest
	// Version this answer holds, so a kept answer from before an edit would
	// save over that edit.
	changed_since: 'server-first',
	// Which Kitchens you cook in, and whose Cookbooks each sees. Settings shows
	// it beside the buttons that change it, and a kept answer is wrong at
	// exactly the moment it matters: a Kitchen joined or left on another
	// device, or another member removing you. Found in live acceptance (#111).
	// The Security Record (#371). Read to learn whether somebody else is
	// signing in or changing things, so a kept answer would hide the very
	// event it is read for.
	list_security_record: 'server-first',
	list_instance_security_record: 'server-first',
	list_kitchens: 'server-first',
	// Your Cookbook, who writes it and the Invites still waiting (#131). The
	// same reason: joining, leaving and renaming happen on other devices and
	// by other Co-authors, and Settings acts on what it shows.
	get_cookbook: 'server-first',
	// What an Invite would do, read the moment it is opened. It is spent or
	// ended elsewhere, and a kept answer would offer a join that then refuses.
	read_cookbook_invite: 'server-first',
	// The same for a Kitchen Invite's link (#469).
	read_kitchen_invite: 'server-first',
	// What leaving a Kitchen keeps, counted the moment the sheet opens. Its
	// whole value is being current: a recipe cooked since changes the count.
	preview_leaving_kitchen: 'server-first',
	// How this Person reads (#112). Settings decides from it whether the
	// recipes follow the interface's Language or were split off, and every
	// save sends back whichever half it is not changing. A kept answer from
	// before a change made on another device shows the two folded when they
	// are not, and writes the old Measures back over the new ones.
	get_reading_preferences: 'server-first',
	// Where what this phone shares goes (#452). Shown beside the choice that
	// changes it, so a kept answer would put back the old choice on sight.
	get_agent_choice: 'server-first',
	// Who you are called (#113), and whether you are an Operator (#533).
	// Settings shows the name beside the button that changes it, and a kept
	// answer from before a rename on another device would offer to change a
	// name you no longer have.
	get_person: 'server-first',
	// Whether this is a Demo, and the Umami it counts with (#408). A kept
	// answer from before the instance stopped counting, or stopped being a
	// Demo, would load the script on a Kamosu that sends nothing anywhere.
	instance_status: 'server-first',
	// Who can get in. Ending a Session on another device must show at once.
	list_sessions: 'server-first',
	list_access_keys: 'server-first',
	// A passkey removed on another device must not still show here (#370).
	list_passkeys: 'server-first',
	// Whether a recipe is shared, and at what address (#171). The share screen
	// offers that address to copy, so a kept answer from before the link was
	// ended, here or on another device, would hand out one that no longer opens.
	get_share_link: 'server-first',
	// Whether a Calendar Link is on and when a calendar last read it (#491).
	// A kept answer from before a link was made on another device would offer
	// to make one, which ends the link that device's calendar holds.
	get_calendar_link: 'server-first',
	list_backups: 'server-first',
	// Whether there is a Runner and when one last asked for work, and the
	// Runner Keys an Operator manages (#260). What a screen shows about a
	// Runner is read from the server each time (#258): a kept answer would
	// say a Runner is there after its Key was revoked, or silent while it works.
	runner_status: 'never',
	list_runner_keys: 'never',
	// The examples a Demo replays (#406) name Jobs of the library a Demo
	// builds when it starts, so a kept answer from before a restart names
	// Jobs that are gone. Kept for offline, where their row says it waits.
	list_replays: 'server-first',
	// The agent's house notes (#344) are edited in the box that shows them,
	// and a kept answer from before a save on another device would put the
	// old notes back over the new ones at the next Save.
	get_house_notes: 'server-first',
	// The Meal Plan (#486). It is planned on one device and read on another,
	// so a kept answer would show the iPad a week without the dinner the phone
	// just put on it. Found in live acceptance. Offline, the week last read is
	// still worth reading.
	get_meal_plan: 'server-first',
	// The Shopping List (#834), for the same reason: it is written from more
	// than one device, and the recipe page offers to add a recipe the list
	// already holds when its copy is old. Offline, the list last read stands.
	get_shopping_list: 'server-first',
	// The list as text, copied and then offered to empty (#834). Never kept on
	// its own: a kept text is older than the list the screen shows, and
	// emptying after copying it took what the text never held. With no
	// network the outbox writes it from the list the phone kept.
	shopping_list_as_text: 'never',
};

/**
 * Writes that change no recipe, each with the few reads it does change (#291).
 * Every other kept read stays phone-first after one; those few are refreshed
 * behind the next time they are asked, however young. Any write not listed
 * makes the next read of anything ask the server first.
 *
 * Opening a recipe tells the server so, for Home's *recently opened*, and it
 * happens on every recipe opened. Counted as a write, it sent every kept read
 * after it to the server first, and a slow server then gave none.
 */
const CHANGES_NO_RECIPE: Partial<Record<OperationName, readonly OperationName[]>> = {
	note_recipe_opened: ['home_shelves'],
};

/**
 * The reads a write that changes no recipe changes, or `undefined` for any
 * other write.
 */
export function readsChangedBy(operation: string): readonly OperationName[] | undefined {
	return CHANGES_NO_RECIPE[operation as OperationName];
}

const READ_SET = new Set<string>(READS);

/** How the Operation called `operation` is answered, or `undefined` for a write. */
export function policyFor(operation: string): Policy | undefined {
	if (!READ_SET.has(operation)) return undefined;
	return EXCEPTIONS[operation as OperationName] ?? 'phone-first';
}

/**
 * The same value always written the same way — keys sorted at every depth —
 * so `{a, b}` and `{b, a}` are one answer and not two.
 */
export function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
	if (value !== null && typeof value === 'object') {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, v]) => v !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
	}
	return JSON.stringify(value ?? null);
}

/**
 * The name an answer is kept under. Operations are POSTs, and a cache keys on
 * GET requests, so each (Operation, input) pair gets a URL of its own that
 * nothing on the server answers.
 */
export function readKey(origin: string, operation: string, input: unknown): string {
	return `${origin}/__kamosu/read/${operation}?${encodeURIComponent(canonical(input ?? {}))}`;
}

/**
 * When an answer was kept on this phone, if it was. The app asks this to say
 * how old a recipe it is showing is; outside a secure page there is no cache
 * to ask and the answer is simply `undefined`.
 */
export async function keptAt(operation: OperationName, input: unknown): Promise<Date | undefined> {
	if (typeof caches === 'undefined') return undefined;
	try {
		const kept = await caches.match(readKey(location.origin, operation, input), {
			cacheName: READS_CACHE,
		});
		const at = Number(kept?.headers.get(KEPT_HEADER));
		return at ? new Date(at) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Whether one attempt to call an Operation says the server is there (#76).
 * `undefined` when it says nothing either way.
 *
 * Every Operation answers in Kamosu's JSON envelope, refusals included, so
 * that is the test: anything else is something standing in front of Kamosu
 * answering for it — the proxy's 502 for a Kamosu that is down (with HTTPS
 * required, how "the server at home is off" usually looks), or a hotel wifi's
 * login page.
 *
 * - A request the browser cancelled on purpose — the page moved on — says nothing.
 * - An answer the phone kept says nothing about the server.
 */
export function serverAnswered(outcome: unknown): boolean | undefined {
	if (!(outcome instanceof Response)) {
		// By name: a DOMException is not an Error everywhere.
		return (outcome as { name?: unknown } | null)?.name === 'AbortError' ? undefined : false;
	}
	if (outcome.headers.has(KEPT_HEADER)) return undefined;
	return outcome.headers.get('content-type')?.includes('application/json') ?? false;
}
