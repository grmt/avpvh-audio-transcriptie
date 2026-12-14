import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, boot, job, key, segment, settle, type } from './admin-harness.js';

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
	vi.useRealTimers();
});

/** Boots straight into the editor of job 7. */
async function editor({ fields = {}, routes = {}, config = {}, search = '?page=avpvh-audio-transcriptie&job=7' } = {}) {
	const booted = await boot({
		search,
		config,
		routes: {
			'GET jobs/7': job(fields),
			'PUT jobs/7/segments': (body) => ({ revision: body.revision + 1 }),
			...routes
		}
	});
	const row = (id) => booted.$(`.avpvh-at-segment[data-id="${id}"]`);
	return { ...booted, row, player: booted.$('#avpvh-at-player') };
}

describe('opening the editor', () => {
	it('opens the job and fragment from the URL, cueing the audio there', async () => {
		const { $, row, player } = await editor({ search: '?page=avpvh-audio-transcriptie&job=7&segment=c' });

		expect(row('c').classList.contains('is-current')).toBe(true);
		expect(document.activeElement).toBe(row('c').querySelector('textarea'));
		expect(player.currentTime).toBe(120);
		expect(player.play).not.toHaveBeenCalled();
		expect($('#avpvh-at-status').textContent).toBe('Klaar');
		expect($('#avpvh-at-segment-count').textContent).toBe('4 fragmenten');
	});

	it('ignores an unknown fragment, a bad job number and a job that fails to load', async () => {
		let booted = await editor({ search: '?page=avpvh-audio-transcriptie&job=7&segment=zz' });
		expect(booted.row('a').classList.contains('is-current')).toBe(true);

		booted = await boot({ search: '?page=avpvh-audio-transcriptie&job=abc' });
		expect(booted.$('.avpvh-at-jobs')).not.toBeNull();

		booted = await boot({ search: '?job=8', routes: { 'GET jobs/8': FakeApi.fail(404, { message: 'Niet gevonden' }) } });
		expect(booted.$('#avpvh-at-view').textContent).toBe('Niet gevonden');
	});

	it('drops a job that loads after the user went elsewhere', async () => {
		const booted = await boot({ routes: { 'GET jobs': [{ id: 7, title: 'A', status: 'complete', progress: 100 }], 'GET jobs/7': job() } });
		const release = booted.api.hold('GET jobs/7');
		booted.$('.avpvh-at-job').click();
		await settle();
		booted.$('[data-tab="jobs"]').click();
		release();
		await settle();
		expect(booted.$('.avpvh-at-editor-head')).toBeNull();

		booted.api.routes['GET jobs/7'] = FakeApi.fail(500, { message: 'Te laat' });
		const late = booted.api.hold('GET jobs/7');
		booted.$('.avpvh-at-job').click();
		await settle();
		booted.$('[data-tab="jobs"]').click();
		late();
		await settle();
		expect(booted.$('#avpvh-at-view').textContent).not.toContain('Te laat');
	});

	it('is read-only without upload rights and shows no player without audio', async () => {
		const { $, row } = await editor({ fields: { audio_url: '', summary: '<p>Kort</p>' }, config: { canEdit: false, canPublish: false } });

		expect(row('a').querySelector('textarea').readOnly).toBe(true);
		expect(row('a').querySelector('.avpvh-at-speaker').disabled).toBe(true);
		expect(row('a').querySelector('.avpvh-at-row-actions')).toBeNull();
		expect($('#avpvh-at-rename')).toBeNull();
		expect($('#avpvh-at-player')).toBeNull();
		expect($('#avpvh-at-publish-panel')).toBeNull();
		expect($('#avpvh-at-summary-panel').hidden).toBe(false, 'Readers see an existing summary.');
		expect($('#avpvh-at-summary-panel .avpvh-at-summary-result').innerHTML).toBe('<p>Kort</p>');
	});

	it('hides the summary section from readers when there is none', async () => {
		const { $ } = await editor({ config: { canEdit: false } });
		expect($('#avpvh-at-summary-panel').hidden).toBe(true);
	});

	it('handles a job without segments', async () => {
		const { $ } = await editor({ fields: { segments: [], duration: null } });
		expect($('#avpvh-at-segment-count').textContent).toBe('0 fragmenten');
		key(document.body, { code: 'ArrowDown', key: 'ArrowDown', ctrlKey: true });
	});

	it('goes back to the list', async () => {
		const { $ } = await editor();
		$('#avpvh-at-back').click();
		await settle();
		expect($('.avpvh-at-jobs')).not.toBeNull();
	});
});

describe('editing and saving', () => {
	it('saves an edit after a pause, with the revision and the changed IDs', async () => {
		const { $, row, api } = await editor();

		type(row('b').querySelector('textarea'), 'Dank u wel, voorzitter');
		expect($('#avpvh-at-save-state').textContent).toBe('· Wijzigingen…');
		await settle(1199);
		expect(api.count('PUT jobs/7/segments')).toBe(0);
		await settle(1);

		const sent = api.last('PUT jobs/7/segments').body;
		expect(sent.revision).toBe(3);
		expect(sent.dirty_ids).toEqual(['b']);
		expect(sent.deleted_ids).toEqual([]);
		expect(sent.segments[1].text).toBe('Dank u wel, voorzitter');
		expect($('#avpvh-at-save-state').textContent).toBe('· Opgeslagen');
	});

	it('fills in the usual party of a speaker', async () => {
		const { row } = await editor();
		const speaker = row('d').querySelector('.avpvh-at-speaker');

		type(speaker, 'Voorzitter');
		expect(row('d').querySelector('.avpvh-at-party').value).toBe('VVD');

		type(speaker, 'Onbekend');
		expect(row('d').querySelector('.avpvh-at-party').value).toBe('VVD', 'An unknown speaker keeps the party.');

		type(row('d').querySelector('.avpvh-at-party'), 'GL');
		await settle(1200);
	});

	it('picks the party a speaker has most often', async () => {
		const { row } = await editor({
			fields: {
				segments: [
					segment('a', 0, 'A', { speaker: 'Jan', party: 'CDA' }),
					segment('b', 10, 'B', { speaker: 'Jan', party: 'VVD' }),
					segment('c', 20, 'C', { speaker: 'Jan', party: 'VVD' }),
					segment('d', 30, 'D')
				]
			}
		});
		type(row('d').querySelector('.avpvh-at-speaker'), 'Jan');
		expect(row('d').querySelector('.avpvh-at-party').value).toBe('VVD');
	});

	it('keeps edits made while a save is running', async () => {
		const { row, api } = await editor();
		const release = api.hold('PUT jobs/7/segments');
		type(row('a').querySelector('textarea'), 'Eerste');
		await settle(1200);
		type(row('a').querySelector('textarea'), 'Tweede');
		release();
		await settle();
		await settle(1200);

		expect(api.count('PUT jobs/7/segments')).toBe(2);
		expect(api.last('PUT jobs/7/segments').body.segments[0].text).toBe('Tweede');
		expect(api.last('PUT jobs/7/segments').body.revision).toBe(4);
	});

	it('deletes a fragment after a second click within three seconds', async () => {
		const { $, row, api } = await editor();
		const button = row('b').querySelector('.avpvh-at-delete-row');

		button.click();
		expect(button.textContent).toBe('Zeker?');
		await settle(3000);
		expect(button.textContent).toBe('−', 'The confirmation expires.');

		button.click();
		button.click();
		expect(row('b')).toBeNull();
		expect(row('c').classList.contains('is-current')).toBe(true);
		expect($('#avpvh-at-segment-count').textContent).toBe('3 fragmenten');
		await settle(1200);
		expect(api.last('PUT jobs/7/segments').body.deleted_ids).toEqual(['b']);
	});

	it('lets a confirmation expire after the row was redrawn', async () => {
		const { row, api } = await editor({ fields: { status: 'transcribing' } });
		row('a').querySelector('.avpvh-at-delete-row').click();
		api.routes['GET jobs/7'] = job({ status: 'transcribing', segments: [...job().segments, segment('e', 240, 'Nieuw')] });
		await settle(3000);
		expect(row('e')).not.toBeNull();
	});

	it('moves focus to the previous fragment when deleting the last one', async () => {
		const { row } = await editor();
		const button = row('d').querySelector('.avpvh-at-delete-row');
		button.click();
		button.click();
		expect(row('c').classList.contains('is-current')).toBe(true);
	});

	it('inserts a fragment after the current one, taking the selected text along', async () => {
		const { row, $$ } = await editor();
		const text = row('a').querySelector('textarea');
		text.setSelectionRange(7, 12);
		const insert = row('a').querySelector('.avpvh-at-insert-row');
		insert.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
		insert.click();

		const rows = $$('.avpvh-at-segment');
		expect(rows).toHaveLength(5);
		expect(rows[1].querySelector('textarea').value).toBe('allen');
		expect(rows[1].querySelector('.avpvh-at-speaker').value).toBe('Anna', 'Labels come from the next fragment.');
		expect(text.value).toBe('Welkom ');
		expect(document.activeElement).toBe(rows[1].querySelector('textarea'));
	});

	it('inserts at the end with empty labels', async () => {
		const { row, $$ } = await editor();
		row('d').querySelector('.avpvh-at-insert-row').click();
		const rows = $$('.avpvh-at-segment');
		expect(rows).toHaveLength(5);
		expect(rows[4].querySelector('.avpvh-at-speaker').value).toBe('');
		expect(rows[4].querySelector('textarea').value).toBe('');
	});

	it('deletes the only fragment', async () => {
		const { $, $$ } = await editor({ fields: { segments: [segment('x', 0, 'Enige')] } });
		const button = $('.avpvh-at-delete-row');
		button.click();
		button.click();
		expect($$('.avpvh-at-segment')).toHaveLength(0);
		expect($('#avpvh-at-segment-count').textContent).toBe('0 fragmenten');
	});

	it('does not start a second save while one runs', async () => {
		const { row, api } = await editor();
		const release = api.hold('PUT jobs/7/segments');
		type(row('a').querySelector('textarea'), 'Eerste');
		await settle(1200);
		type(row('a').querySelector('textarea'), 'Tweede');
		await settle(1200);
		expect(api.count('PUT jobs/7/segments')).toBe(1);
		release();
		await settle();
		await settle(1200);
		expect(api.count('PUT jobs/7/segments')).toBe(2);
		expect(api.last('PUT jobs/7/segments').body.segments[0].text).toBe('Tweede');
	});

	it('merges a newer server version into a conflict and saves again', async () => {
		const newer = job({ revision: 5, segments: [segment('a', 0, 'Server'), segment('b', 60, 'Dank u wel'), segment('z', 200, 'Nieuw op server')] });
		let attempts = 0;
		const { $, row, api } = await editor({
			routes: {
				'PUT jobs/7/segments': (body) => (1 === ++attempts ? FakeApi.fail(409, { message: 'Conflict', data: { current: newer } }) : { revision: body.revision + 1 })
			}
		});
		type(row('b').querySelector('textarea'), 'Lokaal');
		await settle(1200);

		expect($('#avpvh-at-notice').textContent).toBe('Er was een nieuwere versie; je wijzigingen zijn daarmee samengevoegd.');
		expect(row('a').querySelector('textarea').value).toBe('Server');
		expect(row('b').querySelector('textarea').value).toBe('Lokaal');
		expect(row('z')).not.toBeNull();
		await settle(1200);
		expect(api.last('PUT jobs/7/segments').body.revision).toBe(5);
		expect($('#avpvh-at-save-state').textContent).toBe('· Opgeslagen');
	});

	it('stops after repeated conflicts and asks to reload', async () => {
		const { $, row, api } = await editor({
			routes: { 'PUT jobs/7/segments': () => FakeApi.fail(409, { data: { current: job({ revision: 9 }) } }) }
		});
		type(row('b').querySelector('textarea'), 'Lokaal');
		await settle(1200);
		await settle(1200);
		await settle(1200);

		expect($('#avpvh-at-save-state').textContent).toBe('· Niet opgeslagen');
		expect($('#avpvh-at-notice').className).toContain('notice-error');
		type(row('b').querySelector('textarea'), 'Nog meer');
		await settle(5000);
		expect(api.count('PUT jobs/7/segments')).toBe(3);
	});

	it('retries a failed save after five seconds', async () => {
		let attempts = 0;
		const { $, row, api } = await editor({
			routes: { 'PUT jobs/7/segments': (body) => (1 === ++attempts ? FakeApi.fail(500, {}) : { revision: body.revision + 1 }) }
		});
		type(row('b').querySelector('textarea'), 'Lokaal');
		await settle(1200);
		expect($('#avpvh-at-save-state').textContent).toBe('· Opslaan mislukt; nieuwe poging…');

		await settle(5000);
		expect(api.count('PUT jobs/7/segments')).toBe(2);
		expect($('#avpvh-at-save-state').textContent).toBe('· Opgeslagen');
	});

	it('discards the result of a save for a job that was closed', async () => {
		const { $, row, api } = await editor({ routes: { 'PUT jobs/7/segments': FakeApi.fail(500, {}) } });
		type(row('b').querySelector('textarea'), 'Lokaal');
		const release = api.hold('PUT jobs/7/segments');
		await settle(1200);
		window.confirm.mockReturnValue(true);
		$('#avpvh-at-back').click();
		release();
		await settle();
		await settle(6000);
		expect(api.count('PUT jobs/7/segments')).toBe(2);
		expect($('.avpvh-at-jobs')).not.toBeNull();
	});

	it('discards a successful save for a job that was closed', async () => {
		const { $, row, api } = await editor();
		type(row('b').querySelector('textarea'), 'Lokaal');
		const release = api.hold('PUT jobs/7/segments');
		await settle(1200);
		$('[data-tab="settings"]').click();
		await settle();
		release();
		await settle();
		expect(api.count('PUT jobs/7/segments')).toBe(1);
	});

	it('saves before leaving, and stays when unsaved edits are not given up', async () => {
		const { $, row, api } = await editor({ fields: { status: 'transcribing' }, routes: { 'PUT jobs/7/segments': FakeApi.fail(500, {}) } });
		type(row('b').querySelector('textarea'), 'Lokaal');
		window.confirm.mockReturnValue(false);

		$('#avpvh-at-back').click();
		await settle();

		expect(window.confirm).toHaveBeenCalledOnce();
		expect($('.avpvh-at-editor-head')).not.toBeNull();
		expect(api.count('PUT jobs/7/segments')).toBe(1);
		expect(api.count('GET jobs/7')).toBe(2, 'Polling resumes at once.');
	});

	it('stays without polling a finished job', async () => {
		const { $, row, api } = await editor({ routes: { 'PUT jobs/7/segments': FakeApi.fail(500, {}) } });
		type(row('b').querySelector('textarea'), 'Lokaal');
		window.confirm.mockReturnValue(false);
		$('[data-tab="settings"]').click();
		await settle();
		await settle(3000);
		expect(api.count('GET jobs/7')).toBe(1);
		expect($('[data-tab="jobs"]').classList.contains('active')).toBe(true);
	});
});

describe('audio and keyboard', () => {
	it('plays a fragment from its time button', async () => {
		const { row, player } = await editor();
		row('c').querySelector('.avpvh-at-time').click();
		expect(player.currentTime).toBe(120);
		expect(player.play).toHaveBeenCalled();
		expect(row('c').classList.contains('is-current')).toBe(true);
	});

	it('follows playback with the current fragment', async () => {
		const { row, player } = await editor({
			fields: { segments: [segment('a', 0, 'A'), segment('b', 60, 'B'), { ...segment('c', 120, 'C'), end: 100 }] }
		});
		player.currentTime = 70;
		player.dispatchEvent(new Event('timeupdate'));
		expect(row('b').classList.contains('is-current')).toBe(true);

		player.currentTime = 120.0005;
		player.dispatchEvent(new Event('seeked'));
		expect(row('c').classList.contains('is-current')).toBe(true);

		player.currentTime = 500;
		player.dispatchEvent(new Event('play'));
		expect(row('c').classList.contains('is-current')).toBe(true, 'Past the end nothing changes.');
	});

	it('toggles audio with Space outside fields and Ctrl+Space anywhere', async () => {
		const { row, player } = await editor();

		const outside = key(document.body, { code: 'Space' });
		expect(outside.defaultPrevented).toBe(true);
		expect(player.play).toHaveBeenCalledTimes(1);

		const field = key(row('a').querySelector('textarea'), { code: 'Space' });
		expect(field.defaultPrevented).toBe(false);
		expect(player.pause).not.toHaveBeenCalled();

		key(row('a').querySelector('textarea'), { code: 'Space', ctrlKey: true });
		expect(player.pause).toHaveBeenCalledTimes(1);
	});

	it('starts at the current fragment when the audio is elsewhere', async () => {
		const { row, player } = await editor();
		row('c').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
		player.currentTime = 10;
		key(document.body, { code: 'Space' });
		expect(player.currentTime).toBe(120);

		player.pause();
		player.currentTime = 122;
		key(document.body, { code: 'Space' });
		expect(player.currentTime).toBe(122, 'Inside the fragment playback resumes in place.');
	});

	it('moves between visible fragments with Ctrl+arrows', async () => {
		const { row, $ } = await editor();
		key(document.body, { key: 'ArrowDown', ctrlKey: true });
		expect(row('b').classList.contains('is-current')).toBe(true);
		key(document.body, { key: 'ArrowUp', ctrlKey: true });
		key(document.body, { key: 'ArrowUp', ctrlKey: true });
		expect(row('a').classList.contains('is-current')).toBe(true);

		type($('#avpvh-at-search'), 'niets');
		key(document.body, { key: 'ArrowDown', ctrlKey: true });
		key(document.body, { key: 'x' });
	});

	it('does nothing without a player or outside the editor', async () => {
		let booted = await editor({ fields: { audio_url: '' } });
		key(document.body, { code: 'Space' });
		booted.row('a').querySelector('.avpvh-at-time').click();

		booted = await boot();
		expect(key(document.body, { code: 'Space' }).defaultPrevented).toBe(false);
	});

	it('focuses a fragment on keyboard focus', async () => {
		const { row } = await editor();
		row('d').querySelector('textarea').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
		expect(row('d').classList.contains('is-current')).toBe(true);
	});
});

describe('search', () => {
	it('filters on text, speaker and party and jumps to the first hit', async () => {
		const { $, row } = await editor();

		type($('#avpvh-at-search'), 'VVD');
		expect(row('a').hidden).toBe(false);
		expect(row('b').hidden).toBe(true);
		expect($('#avpvh-at-count').textContent).toBe('2 resultaten');

		type($('#avpvh-at-search'), 'dank');
		expect($('#avpvh-at-count').textContent).toBe('1 resultaat');
		expect(row('b').classList.contains('is-current')).toBe(true);

		type($('#avpvh-at-search'), 'xyz');
		expect($('#avpvh-at-count').textContent).toBe('Geen resultaten');

		type($('#avpvh-at-search'), '');
		expect($('#avpvh-at-count').textContent).toBe('');
	});
});

describe('polling', () => {
	it('follows a running transcription until it is complete', async () => {
		const { $, api, row } = await editor({ fields: { status: 'transcribing', progress: 40, audio_url: '', segments: [segment('a', 0, 'Eerste')] } });
		expect($('#avpvh-at-player')).toBeNull();

		api.routes['GET jobs/7'] = job({ status: 'transcribing', progress: 70.4, revision: 4, segments: [segment('a', 0, 'Eerste'), segment('b', 30, 'Tweede')] });
		await settle(3000);
		expect($('#avpvh-at-percent').textContent).toBe('70%');
		expect(row('b')).not.toBeNull();
		expect($('#avpvh-at-player')).not.toBeNull(), 'The player appears once there is audio.';

		api.routes['GET jobs/7'] = FakeApi.fail(503, {});
		await settle(3000);
		expect(api.count('GET jobs/7')).toBe(3);
		await settle(3000);
		expect(api.count('GET jobs/7')).toBe(3, 'After an error the next poll waits five seconds.');

		api.routes['GET jobs/7'] = job({ status: 'complete', revision: 4, summary: '<p>Klaar</p>', segments: [segment('a', 0, 'Eerste'), segment('b', 30, 'Tweede')] });
		await settle(2000);
		expect($('#avpvh-at-status').textContent).toBe('Klaar', 'Polled statuses get their label too.');
		expect($('#avpvh-at-summary-panel .avpvh-at-summary-result').textContent).toContain('Klaar');
		await settle(10000);
		expect(api.count('GET jobs/7')).toBe(4);
	});

	it('keeps the caret in a field that survives a redraw, and moves focus off a removed fragment', async () => {
		const { row, api } = await editor({ fields: { status: 'transcribing' } });
		const text = row('b').querySelector('textarea');
		text.focus();
		text.setSelectionRange(2, 4);
		api.routes['GET jobs/7'] = job({ status: 'transcribing', segments: [segment('a', 0, 'Welkom'), segment('b', 60, 'Dank u wel'), segment('e', 90, 'Nieuw')] });
		await settle(3000);
		const redrawn = row('b').querySelector('textarea');
		expect(redrawn).not.toBe(text);
		expect(document.activeElement).toBe(redrawn);
		expect([redrawn.selectionStart, redrawn.selectionEnd]).toEqual([2, 4]);

		row('e').querySelector('.avpvh-at-speaker').focus();
		row('e').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
		api.routes['GET jobs/7'] = job({ status: 'transcribing', segments: [segment('a', 0, 'Welkom')] });
		await settle(3000);
		expect(row('a').classList.contains('is-current')).toBe(true);

		row('a').querySelector('.avpvh-at-time').focus();
		api.routes['GET jobs/7'] = job({ status: 'transcribing', segments: [] });
		await settle(3000);
		expect(row('a')).toBeNull();
	});

	it('shows, replaces and drops a polled summary', async () => {
		const { $, $$, api } = await editor({ fields: { status: 'transcribing' } });
		const summary = () => $('#avpvh-at-summary-panel .avpvh-at-summary-result')?.textContent;
		api.routes['GET jobs/7'] = job({ status: 'transcribing', summary: '<p>Eerste</p>' });
		await settle(3000);
		expect(summary()).toContain('Eerste');
		api.routes['GET jobs/7'] = job({ status: 'transcribing', summary: '<p>Tweede</p>' });
		await settle(3000);
		expect(summary()).toContain('Tweede');
		expect($$('#avpvh-at-summary-panel .avpvh-at-summary-result')).toHaveLength(1);
		api.routes['GET jobs/7'] = job({ status: 'transcribing', summary: '' });
		await settle(3000);
		expect(summary()).toContain('Tweede', 'A summary that disappears stays on screen.');
	});

	it('keeps unsaved local edits, insertions and deletions over the server version', async () => {
		const { row, api, $$ } = await editor({ fields: { status: 'transcribing' }, routes: { 'PUT jobs/7/segments': FakeApi.fail(500, {}) } });
		type(row('a').querySelector('textarea'), 'Lokaal');
		row('b').querySelector('.avpvh-at-insert-row').click();
		const deleteButton = row('d').querySelector('.avpvh-at-delete-row');
		deleteButton.click();
		deleteButton.click();
		const firstRow = $$('.avpvh-at-segment')[0];
		firstRow.querySelector('.avpvh-at-insert-row');

		api.routes['GET jobs/7'] = job({ status: 'transcribing', segments: [segment('a', 0, 'Server'), segment('b', 60, 'Dank'), segment('c', 120, 'Server c'), segment('d', 180, 'Tot ziens')] });
		await settle(3000);

		const texts = $$('.avpvh-at-segment textarea').map((text) => text.value);
		expect(texts).toEqual(['Lokaal', 'Dank', '', 'Server c']);
	});

	it('places an unsaved insertion at the top when nothing before it remains', async () => {
		const { $, $$, api } = await editor({ fields: { status: 'transcribing', segments: [segment('a', 0, 'A')] }, routes: { 'PUT jobs/7/segments': FakeApi.fail(500, {}) } });
		$('.avpvh-at-insert-row').click();
		api.routes['GET jobs/7'] = job({ status: 'transcribing', segments: [segment('q', 0, 'Q')] });
		await settle(3000);
		expect($$('.avpvh-at-segment textarea').map((text) => text.value)).toEqual(['', 'Q']);
	});

	it('uses only metadata from a poll that overlapped a save', async () => {
		const { row, api } = await editor({ fields: { status: 'transcribing' } });
		const releasePoll = api.hold('GET jobs/7');
		await settle(3000);
		type(row('a').querySelector('textarea'), 'Lokaal');
		await settle(1200);
		api.routes['GET jobs/7'] = job({ status: 'transcribing', progress: 55, segments: [segment('a', 0, 'Oud')] });
		releasePoll();
		await settle();
		expect(row('a').querySelector('textarea').value).toBe('Lokaal');
		expect(row('b')).not.toBeNull();
	});

	it('drops a poll for a job that was closed', async () => {
		const { $, api } = await editor({ fields: { status: 'transcribing' } });
		const release = api.hold('GET jobs/7');
		await settle(3000);
		$('#avpvh-at-back').click();
		await settle();
		release();
		await settle();
		api.routes['GET jobs/7'] = FakeApi.fail(500, {});
		expect($('.avpvh-at-jobs')).not.toBeNull();

		const again = await editor({ fields: { status: 'transcribing' } });
		again.api.routes['GET jobs/7'] = FakeApi.fail(500, {});
		const late = again.api.hold('GET jobs/7');
		await settle(3000);
		again.$('#avpvh-at-back').click();
		late();
		await settle();
		await settle(10000);
		expect(again.api.count('GET jobs/7')).toBe(2);
	});
});

describe('panels', () => {
	it('renames the transcript', async () => {
		const { $, api } = await editor({ routes: { 'PUT jobs/7/title': (body) => ({ ...job(), title: body.title, segments: [] }) } });
		$('#avpvh-at-rename').click();
		expect($('#avpvh-at-rename-panel').hidden).toBe(false);

		type($('#avpvh-at-new-title'), '  ');
		$('#avpvh-at-save-title').click();
		await settle();
		expect($('#avpvh-at-title-result').textContent).toBe(' Vul een naam in.');

		type($('#avpvh-at-new-title'), 'Nieuwe naam');
		$('#avpvh-at-save-title').click();
		await settle();
		expect(api.last('PUT jobs/7/title').body).toEqual({ title: 'Nieuwe naam' });
		expect($('.avpvh-at-title-button').textContent).toBe('Nieuwe naam');
		expect($('#avpvh-at-segment-count').textContent).toBe('4 fragmenten', 'The response does not replace the segments.');

		api.routes['PUT jobs/7/title'] = FakeApi.fail(400, { message: 'Te lang' });
		$('#avpvh-at-save-title').click();
		await settle();
		expect($('#avpvh-at-title-result').textContent).toBe(' Te lang');

		$('#avpvh-at-rename').click();
		expect($('#avpvh-at-rename-panel').hidden).toBe(true);
	});

	it('keeps the renamed title on the job even after switching jobs', async () => {
		const { $, api } = await editor({ routes: { 'PUT jobs/7/title': { title: 'Laat' } } });
		$('#avpvh-at-rename').click();
		type($('#avpvh-at-new-title'), 'Laat');
		const release = api.hold('PUT jobs/7/title');
		$('#avpvh-at-save-title').click();
		$('#avpvh-at-back').click();
		await settle();
		release();
		await settle();
		expect($('.avpvh-at-jobs')).not.toBeNull();
	});

	it('shows where files are stored', async () => {
		let booted = await editor();
		booted.$('#avpvh-at-storage').click();
		expect(booted.$('#avpvh-at-storage-panel a').href).toBe('https://example.org/raad.m4a');
		expect(booted.$('#avpvh-at-storage-panel').textContent).toContain('transcriptie 7; 4 fragmenten.');
		booted.$('#avpvh-at-storage').click();
		expect(booted.$('#avpvh-at-storage-panel').hidden).toBe(true);

		booted = await editor({ fields: { audio_url: '', audio_name: '', segments: [segment('a', 0, 'A')] } });
		booted.$('#avpvh-at-storage').click();
		expect(booted.$('#avpvh-at-storage-panel').textContent).toContain('Geen audiolocatie beschikbaar');
		expect(booted.$('#avpvh-at-storage-panel').textContent).toContain('1 fragment.');

		booted = await editor({ fields: { audio_name: '' } });
		booted.$('#avpvh-at-storage').click();
		expect(booted.$('#avpvh-at-storage-panel a').textContent).toBe('https://example.org/raad.m4a');
	});

	it('exports HTML and Markdown files', async () => {
		const blobs = [];
		const { $ } = await editor({ fields: { title: 'Raad: 12 mei!', summary: '<p>Kort</p>', segments: [segment('a', 0, 'Regel 1\nRegel | 2', { party: 'VVD' }), segment('b', 9, 'B')] } });
		URL.createObjectURL.mockImplementation((blob) => {
			blobs.push(blob);
			return 'blob:export';
		});
		const downloads = [];
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function download() {
			downloads.push(this.download);
		});

		$('#avpvh-at-export-html').click();
		$('#avpvh-at-export-markdown').click();
		await settle(1000);

		expect(downloads).toEqual(['raad-12-mei.html', 'raad-12-mei.md']);
		const html = await blobs[0].text();
		expect(html).toContain('<h1>Raad: 12 mei!</h1>');
		expect(html).toContain('<p>Kort</p>');
		expect(html).toContain('Spreker onbekend');
		expect(html).toContain('Regel 1<br>Regel | 2');
		const markdown = await blobs[1].text();
		expect(markdown).toContain('| 00:00:00 | VVD |  | Regel 1<br>Regel \\| 2 |');
		expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
	});

	it('exports with fallback names and without audio', async () => {
		const { $ } = await editor({ fields: { title: '', audio_url: '', segments: [{ id: 'a', start: 0, end: 1, text: 'Zonder labels' }] } });
		const downloads = [];
		const blobs = [];
		URL.createObjectURL.mockImplementation((blob) => {
			blobs.push(blob);
			return 'blob:export';
		});
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function download() {
			downloads.push(this.download);
		});
		document.documentElement.lang = '';
		$('#avpvh-at-export-html').click();
		$('#avpvh-at-export-markdown').click();
		expect(downloads).toEqual(['transcriptie.html', 'transcriptie.md']);
		expect(await blobs[0].text()).not.toContain('<audio');
		expect(await blobs[1].text()).toContain('# Transcriptie');
		expect(await blobs[1].text()).toContain('| 00:00:00 |  |  | Zonder labels |');

		const named = await editor({ fields: { title: '!!!' } });
		named.$('#avpvh-at-export-html').click();
		named.$('#avpvh-at-export-markdown').click();
		expect(downloads.slice(-2)).toEqual(['transcriptie.html', 'transcriptie.md']);
	});
});
