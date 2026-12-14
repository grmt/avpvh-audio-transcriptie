import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, boot, job, segment, settle, toggle, type } from './admin-harness.js';

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
	vi.useRealTimers();
});

async function editor({ fields = {}, routes = {}, config = {} } = {}) {
	const booted = await boot({
		search: '?page=avpvh-audio-transcriptie&job=7',
		config,
		routes: {
			'GET jobs/7': job(fields),
			'PUT jobs/7/segments': (body) => ({ revision: body.revision + 1 }),
			...routes
		}
	});
	return { ...booted, row: (id) => booted.$(`.avpvh-at-segment[data-id="${id}"]`) };
}

describe('publishing', () => {
	const options = {
		can_manage_menus: true,
		existing_page: null,
		menus: [{ value: 'classic:3', name: 'Hoofdmenu', items: [{ value: 'classic:11', title: 'Raad' }, { value: 'classic:12', title: 'Deze pagina' }] }],
		block_menus: [{ value: 'block:5', name: 'Navigatie' }]
	};

	async function open(routes = {}, fields = {}) {
		const booted = await editor({ fields, routes: { 'GET publishing-options?job_id=7': options, ...routes } });
		toggle(booted.$('#avpvh-at-publish-panel'));
		await settle();
		return booted;
	}

	it('offers the shortcode and creates a draft page', async () => {
		const { $, api } = await open({ 'POST jobs/7/publish': { url: 'https://example.org/raad/', edit_url: 'https://example.org/wp-admin/post.php?post=4' } });

		expect($('#avpvh-at-shortcode').value).toBe('[avpvh_audio_transcriptie id="7"]');
		expect($('#avpvh-at-page-title').value).toBe('Raadsvergadering');
		expect($('#avpvh-at-page-parent').disabled).toBe(true);

		$('#avpvh-at-page-create').click();
		await settle();

		expect(api.last('POST jobs/7/publish').body).toEqual({ title: 'Raadsvergadering', status: 'draft', menu_ref: '', parent_ref: '' });
		expect($('#avpvh-at-page-result a').href).toBe('https://example.org/raad/');
		expect($('#avpvh-at-page-create').textContent).toBe('Pagina bijwerken');
		expect($('#avpvh-at-publish-panel summary strong').textContent).toBe('Transcriptiepagina bijwerken');
	});

	it('publishes into a menu under a parent item', async () => {
		const { $, api } = await open({ 'POST jobs/7/publish': { url: 'u', edit_url: 'e' } });
		const menu = $('#avpvh-at-page-menu');

		menu.value = 'classic:3';
		menu.dispatchEvent(new Event('change'));
		expect($('#avpvh-at-page-status').value).toBe('publish', 'A menu needs a published page.');
		expect($('#avpvh-at-page-parent').disabled).toBe(false);
		$('#avpvh-at-page-parent').value = 'classic:11';

		$('#avpvh-at-page-create').click();
		await settle();
		expect(api.last('POST jobs/7/publish').body).toMatchObject({ status: 'publish', menu_ref: 'classic:3', parent_ref: 'classic:11' });

		menu.value = '0';
		menu.dispatchEvent(new Event('change'));
		$('#avpvh-at-page-status').dispatchEvent(new Event('change'));
		menu.value = 'block:5';
		menu.dispatchEvent(new Event('change'));
		expect($('#avpvh-at-page-parent').options).toHaveLength(1);
	});

	it('shows an existing page with its menu place, without its own menu item as parent', async () => {
		const { $ } = await open({
			'GET publishing-options?job_id=7': {
				...options,
				can_manage_menus: false,
				block_menus: undefined,
				existing_page: { title: 'Bestaand', status: 'publish', menu_ref: 'classic:3', parent_ref: 'classic:11', menu_item_ref: 'classic:12' }
			}
		});

		expect($('#avpvh-at-publish-panel summary strong').textContent).toBe('Transcriptiepagina bijwerken');
		expect($('#avpvh-at-page-title').value).toBe('Bestaand');
		expect($('#avpvh-at-page-status').value).toBe('publish');
		expect($('#avpvh-at-page-menu').value).toBe('classic:3');
		expect($('#avpvh-at-page-menu').disabled).toBe(true, 'Without menu rights the menu is fixed.');
		expect([...$('#avpvh-at-page-parent').options].map((option) => option.value)).toEqual(['0', 'classic:11']);
		expect($('#avpvh-at-page-parent').value).toBe('classic:11');
	});

	it('copies the shortcode, or selects it when the clipboard is unavailable', async () => {
		const { $ } = await open();
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
		$('#avpvh-at-copy-shortcode').click();
		await settle();
		expect(navigator.clipboard.writeText).toHaveBeenCalledWith('[avpvh_audio_transcriptie id="7"]');
		expect($('#avpvh-at-save-state').textContent).toBe('· Shortcode gekopieerd');

		navigator.clipboard.writeText.mockRejectedValue(new Error('denied'));
		$('#avpvh-at-copy-shortcode').click();
		await settle();
		expect($('#avpvh-at-save-state').textContent).toBe('· Shortcode geselecteerd; druk op Ctrl+C');
	});

	it('works without any menus', async () => {
		const { $ } = await open({ 'GET publishing-options?job_id=7': { can_manage_menus: true, existing_page: null } });
		expect($('#avpvh-at-page-menu').options).toHaveLength(1);
	});

	it('ignores a copy that finishes after leaving the editor', async () => {
		const { $ } = await open();
		let done;
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => new Promise((resolve) => { done = resolve; }) }, configurable: true });
		$('#avpvh-at-copy-shortcode').click();
		$('[data-tab="settings"]').click();
		await settle();
		done();
		await settle();
		expect($('#avpvh-at-save-state')).toBeNull();
	});

	it('reports errors when loading options and when saving', async () => {
		let booted = await open({ 'GET publishing-options?job_id=7': FakeApi.fail(403, { message: 'Geen recht' }) });
		expect(booted.$('#avpvh-at-publish-panel .avpvh-at-panel-body').textContent).toBe('Geen recht');

		booted = await open({ 'POST jobs/7/publish': FakeApi.fail(400, { message: 'Menu bestaat niet' }) });
		booted.$('#avpvh-at-page-create').click();
		await settle();
		expect(booted.$('#avpvh-at-page-result').textContent).toBe(' Menu bestaat niet');
		expect(booted.$('#avpvh-at-page-create').disabled).toBe(false);
	});

	it('loads once, and closes when opened again after loading', async () => {
		const { $, api } = await open();
		const panel = $('#avpvh-at-publish-panel');
		toggle(panel, false);
		toggle(panel, true);
		await settle();
		expect(api.count('GET publishing-options?job_id=7')).toBe(1);
	});
});

describe('summary', () => {
	async function open(config = {}, fields = {}, routes = {}) {
		const booted = await editor({ config, fields, routes });
		toggle(booted.$('#avpvh-at-summary-panel'));
		return booted;
	}

	it('makes a summary with the edited prompts after saving pending edits', async () => {
		const { $, api, row } = await open({}, {}, { 'POST jobs/7/summary': { summary: '<p>Kern</p>' } });
		expect($('#avpvh-at-summary-procedure').value).toBe('Procedure');
		expect($('#avpvh-at-summary-panel').textContent).toContain('Route: transcriptieservice.');
		type(row('a').querySelector('textarea'), 'Gewijzigd');
		type($('#avpvh-at-summary-content'), 'Let op de begroting');

		$('#avpvh-at-run-summary').click();
		await settle();

		expect(api.calls.map((call) => call.key)).toContain('PUT jobs/7/segments');
		expect(api.last('POST jobs/7/summary').body).toEqual({ procedure_prompt: 'Procedure', content_prompt: 'Let op de begroting' });
		expect($('#avpvh-at-summary-result').textContent).toBe(' Samenvatting gemaakt.');
		expect($('.avpvh-at-summary-result').innerHTML).toBe('<h3>Samenvatting</h3><p>Kern</p>');
		expect($('#avpvh-at-run-summary').disabled).toBe(false);
	});

	it('follows a summary made in the background', async () => {
		const { $, api } = await open({}, {}, { 'POST jobs/7/summary': { summary_pending: true } });
		api.routes['GET jobs/7'] = job({ summary_pending: true });
		$('#avpvh-at-run-summary').click();
		await settle();
		expect($('#avpvh-at-summary-result').textContent).toBe(' De samenvatting is gestart en verschijnt zodra deze klaar is.');

		api.routes['GET jobs/7'] = job({ summary: '<p>Later</p>' });
		await settle(3000);
		expect($('.avpvh-at-summary-result').textContent).toContain('Later');
	});

	it('shows an existing summary, a pending one, and errors', async () => {
		const { $, api } = await open({ aiClientAvailable: true }, { summary: '<p>Oud</p>', summary_pending: true }, { 'POST jobs/7/summary': FakeApi.fail(502, { message: 'Provider weg' }) });
		expect($('.avpvh-at-summary-result').textContent).toContain('Bestaande samenvatting');
		expect($('#avpvh-at-summary-panel').textContent).toContain('Route: centrale WordPress AI Client.');
		expect($('#avpvh-at-summary-panel').textContent).toContain('Er wordt op de achtergrond een samenvatting gemaakt');

		$('#avpvh-at-run-summary').click();
		await settle();
		expect($('#avpvh-at-summary-result').textContent).toBe(' Provider weg');
		expect(api.count('POST jobs/7/summary')).toBe(1);
	});

	it('names the direct LLM API as route', async () => {
		const { $ } = await open({ defaults: { summary_api_url: 'https://llm.example' } });
		expect($('#avpvh-at-summary-panel').textContent).toContain('Route: direct ingestelde LLM-API.');
		expect($('#avpvh-at-summary-procedure').value).toBe('');
	});

	it('explains the missing configuration and links to the settings for admins', async () => {
		const { $ } = await open({ summaryConfigured: false }, {}, { 'GET settings': { service_url: '' } });
		expect($('#avpvh-at-run-summary').disabled).toBe(true);
		$('#avpvh-at-summary-settings').click();
		await settle();
		expect($('.avpvh-at-settings')).not.toBeNull();

		const editorOnly = await open({ summaryConfigured: false, canManage: false });
		expect(editorOnly.$('#avpvh-at-summary-settings')).toBeNull();
	});

	it('closes when opened again, and ignores a result for a closed job', async () => {
		const { $, api } = await open({}, {}, { 'POST jobs/7/summary': { summary: '<p>Te laat</p>' } });
		const panel = $('#avpvh-at-summary-panel');
		toggle(panel, false);
		toggle(panel, true);
		const release = api.hold('POST jobs/7/summary');
		$('#avpvh-at-run-summary').click();
		await settle();
		$('#avpvh-at-back').click();
		await settle();
		release();
		await settle();
		expect($('.avpvh-at-jobs')).not.toBeNull();
	});

	it('does not open the form for readers', async () => {
		const { $ } = await open({ canEdit: false }, { summary: '<p>Kort</p>' });
		expect($('#avpvh-at-run-summary')).toBeNull();
	});
});

describe('history', () => {
	const revisions = [{ revision: 2, created_at: '2026-12-14 10:00' }, { revision: 1, created_at: '2026-12-13 09:00' }];

	it('lists versions and restores one after confirmation', async () => {
		const restored = job({ revision: 6, segments: [segment('a', 0, 'Oude tekst')] });
		const { $, api, row } = await editor({ routes: { 'GET jobs/7/history': revisions, 'POST jobs/7/restore/2': restored } });
		type(row('b').querySelector('textarea'), 'Nog niet opgeslagen');
		$('#avpvh-at-history').click();
		await settle();

		const buttons = [...document.querySelectorAll('.avpvh-at-restore')];
		expect(buttons.map((button) => button.textContent)).toEqual(['Versie 2 · 2026-12-14 10:00', 'Versie 1 · 2026-12-13 09:00']);

		window.confirm.mockReturnValueOnce(false);
		buttons[0].click();
		await settle();
		expect(api.count('POST jobs/7/restore/2')).toBe(0);

		buttons[0].click();
		await settle();
		expect(api.count('PUT jobs/7/segments')).toBe(1, 'Pending edits are saved first.');
		expect(row('a').querySelector('textarea').value).toBe('Oude tekst');
		expect(row('b')).toBeNull();

		$('#avpvh-at-history').click();
		await settle();
		$('#avpvh-at-history').click();
		expect($('#avpvh-at-history-panel').hidden).toBe(true);
	});

	it('polls again after restoring a running job, and reports errors', async () => {
		const { $, api } = await editor({
			fields: { status: 'transcribing' },
			routes: { 'GET jobs/7/history': revisions, 'POST jobs/7/restore/1': job({ status: 'transcribing' }) }
		});
		$('#avpvh-at-history').click();
		await settle();
		document.querySelectorAll('.avpvh-at-restore')[1].click();
		await settle();
		await settle(3000);
		expect(api.count('GET jobs/7')).toBeGreaterThan(1);

		api.routes['POST jobs/7/restore/1'] = FakeApi.fail(500, { message: 'Herstel mislukt' });
		$('#avpvh-at-history').click();
		$('#avpvh-at-history').click();
		await settle();
		const button = document.querySelectorAll('.avpvh-at-restore')[1];
		button.click();
		await settle();
		expect($('#avpvh-at-notice').textContent).toBe('Herstel mislukt');
		expect(button.disabled).toBe(false);
	});

	it('resumes polling after a failed restore of a running job', async () => {
		const { $, api } = await editor({ fields: { status: 'transcribing' }, routes: { 'GET jobs/7/history': revisions, 'POST jobs/7/restore/2': FakeApi.fail(500, { message: 'Nee' }) } });
		$('#avpvh-at-history').click();
		await settle();
		document.querySelector('.avpvh-at-restore').click();
		await settle();
		const before = api.count('GET jobs/7');
		await settle(3000);
		expect(api.count('GET jobs/7')).toBe(before + 1);
	});

	it('takes the restored version when a save ran during the restore', async () => {
		const restored = job({ revision: 8, segments: [segment('a', 0, 'Hersteld')] });
		const { $, api, row } = await editor({ routes: { 'GET jobs/7/history': revisions, 'POST jobs/7/restore/2': restored } });
		$('#avpvh-at-history').click();
		await settle();
		const releaseRestore = api.hold('POST jobs/7/restore/2');
		document.querySelector('.avpvh-at-restore').click();
		await settle();
		type(row('b').querySelector('textarea'), 'Tijdens herstel');
		const releaseSave = api.hold('PUT jobs/7/segments');
		await settle(1200);
		releaseRestore();
		await settle();
		releaseSave();
		await settle();
		await settle(6000);
		expect(row('a').querySelector('textarea').value).toBe('Hersteld');
		expect(api.count('PUT jobs/7/segments')).toBe(1, 'The old job\'s save is not retried or rescheduled.');
	});

	it('drops a failed save that ran during a restore', async () => {
		const { $, api, row } = await editor({ routes: { 'GET jobs/7/history': revisions, 'POST jobs/7/restore/2': job({ revision: 8 }), 'PUT jobs/7/segments': FakeApi.fail(500, {}) } });
		$('#avpvh-at-history').click();
		await settle();
		const releaseRestore = api.hold('POST jobs/7/restore/2');
		document.querySelector('.avpvh-at-restore').click();
		await settle();
		type(row('b').querySelector('textarea'), 'Tijdens herstel');
		const releaseSave = api.hold('PUT jobs/7/segments');
		await settle(1200);
		releaseRestore();
		await settle();
		releaseSave();
		await settle();
		await settle(6000);
		expect(api.count('PUT jobs/7/segments')).toBe(1);
		expect($('#avpvh-at-save-state').textContent).toBe('');
	});

	it('resumes polling after a failed restore of a finished job only when needed', async () => {
		const { $, api } = await editor({ routes: { 'GET jobs/7/history': revisions, 'POST jobs/7/restore/2': FakeApi.fail(500, { message: 'Nee' }) } });
		$('#avpvh-at-history').click();
		await settle();
		document.querySelector('.avpvh-at-restore').click();
		await settle();
		await settle(3000);
		expect(api.count('GET jobs/7')).toBe(1);
	});

	it('drops a restore for a job that was closed', async () => {
		const { $, api } = await editor({ routes: { 'GET jobs/7/history': revisions, 'POST jobs/7/restore/2': job({ title: 'Hersteld' }) } });
		$('#avpvh-at-history').click();
		await settle();
		const release = api.hold('POST jobs/7/restore/2');
		document.querySelector('.avpvh-at-restore').click();
		await settle();
		$('#avpvh-at-back').click();
		await settle();
		release();
		await settle();
		expect($('.avpvh-at-jobs')).not.toBeNull();
	});

	it('shows versions read-only, an empty history and load errors', async () => {
		let booted = await editor({ config: { canEdit: false }, routes: { 'GET jobs/7/history': revisions } });
		booted.$('#avpvh-at-history').click();
		await settle();
		expect(booted.$('.avpvh-at-restore')).toBeNull();
		expect(booted.$('#avpvh-at-history-panel p').textContent).toBe('Versie 2 · 2026-12-14 10:00');

		booted = await editor({ routes: { 'GET jobs/7/history': [] } });
		booted.$('#avpvh-at-history').click();
		await settle();
		expect(booted.$('#avpvh-at-history-panel').textContent).toContain('Nog geen eerdere versies.');

		booted = await editor({ routes: { 'GET jobs/7/history': FakeApi.fail(500, { message: 'Stuk' }) } });
		booted.$('#avpvh-at-history').click();
		await settle();
		expect(booted.$('#avpvh-at-history-panel').textContent).toBe('Stuk');
	});
});
