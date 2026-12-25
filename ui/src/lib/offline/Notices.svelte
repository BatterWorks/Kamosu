<!--
	Which "not right now" card the top of the page carries, if any (#76).

	One at a time, the most pressing first: offline, then an insecure
	connection, then the library waiting, then the Home Screen. Each is said
	once and put away. Putting away the warning and the nudge is remembered on
	this device, and Settings keeps both facts for anyone who wants them back.
	The offline card is put away for as long as this spell offline lasts, and
	"When I'm on wifi" only until Kamosu is next opened, because on an iPhone
	that tap is the only way the library ever arrives.

	Nothing here ever stands between a person and the page: a stranger arriving
	from a Share Link must not meet a wall (ADR 0013).

	A Demo offers neither the library nor the Home Screen, and copies nothing
	onto the phone by itself (#426, option 1, chosen 23 October 2026): its
	library goes back every morning, and its welcome card is the first thing a
	visitor reads. Settings still offers both, as on any instance, and says how
	far a fill asked for there has got.
-->
<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { useRoom } from '#lib/room.svelte.js';
	import { signingIn } from '#lib/shell/signing-in.svelte.js';
	import { aDate } from '#lib/dates.js';
	import { untrack } from 'svelte';
	import { useKamosu } from '#lib/kamosu.js';
	import { demo, learnWhetherADemo } from '#lib/demo.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import Notice from './Notice.svelte';
	import InstallSteps from './InstallSteps.svelte';
	import { Online, install, onNetworkChange, thisDevice, type Device } from './device.svelte';
	import LibraryOffer from './LibraryOffer.svelte';
	import { sessions, useLibrary, whenAnUpgradeTakesThePage } from './library.svelte';
	import { theUnsaid } from '#lib/unsaid.svelte.js';
	import { standing } from './standing.svelte';
	import { justChangedWords, putAway, wasPutAway } from './put-away';

	interface Props {
		/** The facts the cards are chosen from. The app reads this browser; a test brings its own. */
		device?: Device;
	}

	let { device = thisDevice() }: Props = $props();

	const kamosu = useKamosu();
	const online = new Online();
	const room = useRoom();
	const library = useLibrary();

	/** The spell offline whose card was put away. */
	let offlineAway = $state<number | undefined>(undefined);
	let insecureAway = $state(wasPutAway('insecure'));
	let installAway = $state(wasPutAway('install'));
	// Not on the page that loads right after Kamosu's words changed, which
	// carries the line saying so (#653, G9): the card waits for the next page
	// this visit moves to.
	let wordsJustChanged = $state(justChangedWords());
	afterNavigate(({ type }) => {
		if (type !== 'enter') wordsJustChanged = false;
	});
	let libraryLater = $state(false);
	/** Whether this device has heard if it is a Demo, which a first arrival has not. */
	let asked = $state(false);

	$effect(() => {
		// Looked at again whenever a Session begins here.
		void sessions.began;
		untrack(() => void startLibrary());
		// And when an upgrade's worker takes the page, which empties what the
		// phone kept (#838): the library says so and comes back at once.
		// Nothing reloads the page, which may be a cooking under way.
		const stopWatching = whenAnUpgradeTakesThePage(() => void startLibrary());
		// Where the phone says when it reaches wifi, a waiting library starts then.
		const stopListening = onNetworkChange(() => {
			if (library.phase === 'absent' && !demo.is && device.wifi() === true) void library.fill();
		});
		return () => {
			stopWatching();
			stopListening();
		};
	});

	/**
	 * Look at the library, and bring it over by itself, but never in a Demo.
	 * Whether this is one is asked first: a first arrival has no hint on the
	 * device yet, and a fill started meanwhile would not stop.
	 */
	async function startLibrary() {
		await learnWhetherADemo(kamosu);
		asked = true;
		await library.start(device.wifi(), { byItself: !demo.is });
	}

	const card = $derived.by(() => {
		// One card at a time (U7): what was refused is said first (#945).
		if (theUnsaid()) return undefined;
		if (!online.current) return offlineAway === online.spell ? undefined : 'offline';
		if (!device.secure) return insecureAway ? undefined : 'insecure';
		// Nothing below on a first arrival until it is known not to be a Demo.
		if (demo.is || !asked) return undefined;
		if (library.phase === 'filling') return 'filling';
		if (library.phase === 'absent' && !libraryLater) return 'library';
		// Not on the wide layout, where "keep Kamosu on your phone" means nothing
		// to a laptop, and not before anyone is signed in (#226, #214).
		if (
			!device.installed &&
			!install.accepted &&
			!installAway &&
			!wordsJustChanged &&
			!room.wide &&
			signingIn.signedIn === true
		)
			return 'install';
		return undefined;
	});

	const when = (date: Date) => aDate(date);
</script>

{#if card === 'offline'}
	<Notice
		title={m.offline_title()}
		actions={[{ label: m.notice_got_it(), act: () => (offlineAway = online.spell) }]}
	>
		{#if standing.branchId && library.onlyOpened(standing.branchId) && standing.keptAt}
			<p>{m.offline_cached({ date: when(standing.keptAt) })}</p>
		{:else if library.filledAt}
			<p>{room.wide ? m.offline_held_device() : m.offline_held()}</p>
		{:else}
			<p>{room.wide ? m.offline_unfilled_device() : m.offline_unfilled()}</p>
		{/if}
	</Notice>
{:else if card === 'insecure'}
	<Notice
		title={m.offline_insecure_title()}
		tone="warning"
		actions={[
			{
				label: m.notice_got_it(),
				act: () => {
					putAway('insecure');
					insecureAway = true;
				},
			},
		]}
	>
		<p>{room.wide ? m.offline_insecure_body_device() : m.offline_insecure_body()}</p>
	</Notice>
{:else if card === 'library'}
	<Notice
		title={room.wide ? m.offline_library_title_device() : m.offline_library_title()}
		tone="pause"
		actions={[
			{ label: m.offline_library_fetch(), act: () => void library.fill(), primary: true },
			{
				// Wifi is no help to a phone with no storage left.
				label: library.full ? m.offline_not_now() : m.offline_library_later(),
				act: () => (libraryLater = true),
			},
		]}
	>
		<LibraryOffer />
	</Notice>
{:else if card === 'filling'}
	<Notice
		title={room.wide ? m.offline_library_title_device() : m.offline_library_title()}
		tone="pause"
	>
		<p>{m.offline_library_filling({ done: library.done, total: library.total })}</p>
	</Notice>
{:else if card === 'install'}
	<Notice
		title={m.offline_install_title()}
		actions={[
			{
				label: m.offline_not_now(),
				act: () => {
					putAway('install');
					installAway = true;
				},
			},
		]}
	>
		<InstallSteps apple={device.apple} />
	</Notice>
{/if}
