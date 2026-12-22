/**
 * What `changed_since` answers the edit screen before a save (#852): the
 * recipe as it stands (`mine`) laid over the Version the screen opened on
 * (`theirs`). With nothing given, the recipe has not moved.
 */
import type { ChangedSinceOutput, GetRecipeOutput } from '#lib/api/catalogue.js';

type Content = GetRecipeOutput['versions'][number]['content'];
type Row = ChangedSinceOutput['ingredients'][number];

const EMPTY: Content = {
	title: 'Dan Dan Noodles',
	yield: null,
	prep_time_minutes: null,
	cook_time_minutes: null,
	note: null,
	main_photo: null,
	nutrition: null,
	source: null,
	ingredients: [],
	steps: [],
};

/** Rows paired by place, which is all a test needs: a line past the other's end stands alone. */
function rowsOf(then: { kind: string; text: string }[], now: { kind: string; text: string }[]) {
	return Array.from({ length: Math.max(then.length, now.length) }, (_, index): Row => {
		const mine = now[index];
		const theirs = then[index];
		return {
			kind: (mine ?? theirs)?.kind,
			state: !mine
				? 'only-theirs'
				: !theirs
					? 'only-mine'
					: mine.text === theirs.text
						? 'same'
						: 'changed',
			from_branch_point: theirs !== undefined,
			place: { mine: index, theirs: index },
			mine: mine ? { kind: mine.kind, text: mine.text, index } : null,
			theirs: theirs ? { kind: theirs.kind, text: theirs.text, index } : null,
		} as Row;
	});
}

export function changedSince(
	then: Partial<Content> = {},
	now: Partial<Content> = {},
	over: Partial<ChangedSinceOutput> & { head?: string } = {},
): ChangedSinceOutput {
	const { head = 'v_newer', ...rest } = over;
	const before: Content = { ...EMPTY, ...then };
	const after: Content = { ...before, ...now };
	const newest = Object.keys(now).length === 0;
	const side = (content: Content, version_id: string): ChangedSinceOutput['mine'] => ({
		branch_id: 'mine',
		cookbook: { id: 'c_1', name: null, authors: [{ person_id: 'p_1', name: 'Stéphane' }] },
		name: null,
		mine: true,
		arrived: false,
		hand_id: 'h_mine',
		hand_name: 'Stéphane',
		language: 'en',
		head_version_id: version_id,
		content,
		readings: content.ingredients.map(() => null),
		measured: {
			ingredients: content.ingredients.map(() => null),
			steps: content.steps.map(() => null),
		},
		components: [],
	});
	const field = (name: keyof Content) => ({
		same: JSON.stringify(before[name]) === JSON.stringify(after[name]),
		mine: after[name],
		theirs: before[name],
	});
	return {
		lineage_id: 'l_1',
		branch_point_version_id: 'v_opened',
		version: {
			version_id: 'v_opened',
			sequence: 1,
			name: null,
			change_note: null,
			created_at: '2026-09-20T00:00:00Z',
			hand_id: 'h_mine',
			hand_name: 'Stéphane',
			newest,
			folded: false,
		},
		newest_save: {
			hand_id: 'p_h',
			hand_name: 'Hélène',
			created_at: '2026-09-21T10:00:00Z',
			alone: true,
		},
		cooking: {
			steps: after.steps.map((row) =>
				row.kind === 'step' ? { uses: [], by_hand: false, timer_seconds: null } : null,
			),
		},
		writes: true,
		keeping_needs_name: false,
		mine: side(after, newest ? 'v_opened' : head),
		theirs: side(before, 'v_opened'),
		ingredients: rowsOf(before.ingredients, after.ingredients),
		steps: rowsOf(before.steps, after.steps),
		fields: {
			title: field('title'),
			yield: field('yield'),
			prep_time_minutes: field('prep_time_minutes'),
			cook_time_minutes: field('cook_time_minutes'),
			source: field('source'),
			note: field('note'),
			nutrition: field('nutrition'),
			main_photo: field('main_photo'),
		},
		...rest,
	};
}
