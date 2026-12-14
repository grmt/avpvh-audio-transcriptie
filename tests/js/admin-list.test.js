import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, FakeUpload, boot, job, settle, type } from './admin-harness.js';

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
	vi.useRealTimers();
});

describe('job list', () => {
	it('lists jobs with their status and opens one', async () => {
		const { $, $$, api } = await boot({
			routes: {
				'GET jobs': [
					{ id: 7, title: 'Raad <b>', status: 'transcribing', progress: 41.6 },
					{ id: 8, title: 'Commissie', status: 'iets-nieuws', progress: 0 },
					{ id: 9, title: 'Zonder status', status: null, progress: 0 }
				],
				'GET jobs/7': job()
			}
		});

		const rows = $$('.avpvh-at-job');
		expect(rows).toHaveLength(3);
		expect(rows[2].textContent).toContain('Open transcriptie ·  · 0%');
		expect(rows[0].innerHTML).toContain('Raad &lt;b&gt;');
		expect(rows[0].textContent).toContain('Transcriberen · 42%');
		expect(rows[1].textContent).toContain('iets-nieuws', 'Unknown statuses are shown as-is.');
		expect(api.calls[0].headers['X-WP-Nonce']).toBe('nonce-1');

		rows[0].click();
		await settle();
		expect($('.avpvh-at-title-button').textContent).toBe('Raadsvergadering');
	});

	it('shows an empty list, and no new-job form without upload rights', async () => {
		const { $ } = await boot({ config: { canEdit: false, canManage: false } });

		expect($('.avpvh-at-jobs').textContent).toContain('Nog geen transcripties.');
		expect($('.avpvh-at-new-panel')).toBeNull();
		expect($('[data-tab="settings"]')).toBeNull();
	});

	it('shows API errors, including unparsable answers', async () => {
		let view = (await boot({ routes: { 'GET jobs': FakeApi.fail(500, { message: 'Kapot' }) } })).$('#avpvh-at-view');
		expect(view.textContent).toBe('Kapot');

		view = (await boot({ routes: { 'GET jobs': FakeApi.fail(502, 'geen object') } })).$('#avpvh-at-view');
		expect(view.textContent).toBe('De aanvraag is mislukt (HTTP 502).');

		view = (await boot({ routes: { 'GET jobs': { __raw: true, status: 200, text: '<html>' } } })).$('#avpvh-at-view');
		expect(view.textContent).toBe('De aanvraag is mislukt (HTTP 200).');
	});

	it('ignores a job list that arrives after leaving the list', async () => {
		const { $, api } = await boot({ routes: { 'GET settings': { service_url: '' } } });
		const release = api.hold('GET jobs');
		$('[data-tab="jobs"]').click();
		await settle();
		$('[data-tab="settings"]').click();
		await settle();
		release();
		await settle();

		expect($('.avpvh-at-settings')).not.toBeNull();
		expect($('.avpvh-at-jobs')).toBeNull();
	});

	it('drops a list error that arrives after leaving the list', async () => {
		const { $, api } = await boot({ routes: { 'GET settings': { service_url: '' } } });
		api.routes['GET jobs'] = FakeApi.fail(500, { message: 'Te laat' });
		const release = api.hold('GET jobs');
		$('[data-tab="jobs"]').click();
		await settle();
		$('[data-tab="settings"]').click();
		release();
		await settle();
		expect($('#avpvh-at-view').textContent).not.toContain('Te laat');
	});

	it('handles an empty response body', async () => {
		const { $ } = await boot({ routes: { 'GET jobs': undefined } });
		expect($('#avpvh-at-view').textContent).toContain('');
	});
});

describe('new transcription', () => {
	const created = {
		job: { id: 9 },
		upload_url: 'https://service.example/upload/9',
		upload_headers: { 'x-amz-acl': 'private' }
	};

	async function choose(app, file = new File(['abcd'], 'raad.m4a', { type: 'audio/mp4' })) {
		Object.defineProperty(app.querySelector('#avpvh-at-audio'), 'files', { value: file ? [file] : [], configurable: true });
	}

	it('asks for a file first', async () => {
		const { app, $ } = await boot();
		await choose(app, null);

		$('#avpvh-at-start').click();
		await settle();

		expect($('#avpvh-at-notice').hidden).toBe(false);
		expect($('#avpvh-at-notice').className).toContain('notice-warning');
		expect($('#avpvh-at-notice').textContent).toBe('Kies eerst een audiobestand.');
	});

	it('creates the job, uploads to the service and opens the editor', async () => {
		const { app, $, api } = await boot({
			config: { defaults: { provider: 'openai', default_model: 'large-v3-turbo', default_language: 'en', chunk_minutes: 5, default_prompt: 'Prompt', default_glossary: 'Term' } },
			routes: {
				'POST jobs': created,
				'POST jobs/9/upload-complete': {},
				'GET jobs/9': job({ id: 9, status: 'queued', progress: 0, segments: [] })
			}
		});
		await choose(app);
		type($('#avpvh-at-title'), 'Nieuwe raad');

		$('#avpvh-at-start').click();
		await settle();

		expect(api.last('POST jobs').body).toEqual({
			filename: 'raad.m4a',
			size: 4,
			content_type: 'audio/mp4',
			title: 'Nieuwe raad',
			provider: 'openai',
			model: 'large-v3-turbo',
			language: 'en',
			chunk_minutes: 5,
			prompt: 'Prompt',
			glossary: 'Term'
		});
		const [upload] = FakeUpload.instances;
		expect(upload.method).toBe('PUT');
		expect(upload.url).toBe(created.upload_url);
		expect(upload.headers).toEqual({ 'x-amz-acl': 'private' });
		expect(api.count('POST jobs/9/upload-complete')).toBe(1);
		expect($('#avpvh-at-status').textContent).toBe('In de wachtrij');
	});

	it('uses built-in defaults without saved ones', async () => {
		const { $ } = await boot({ config: { defaults: undefined } });

		expect($('#avpvh-at-provider').value).toBe('faster-whisper');
		expect($('#avpvh-at-model').value).toBe('medium');
		expect($('#avpvh-at-language').value).toBe('nl');
		expect($('#avpvh-at-chunk').value).toBe('10');
	});

	it.each([
		[{ status: 403 }, 'Upload mislukt (HTTP 403).'],
		[{ error: true }, 'De uploadverbinding is mislukt.']
	])('reports a failed upload (%o) and re-enables the button', async (outcome, message) => {
		const { app, $ } = await boot({ routes: { 'POST jobs': { ...created, upload_headers: undefined } } });
		await choose(app);
		FakeUpload.outcome = outcome;

		$('#avpvh-at-start').click();
		await settle();

		expect($('#avpvh-at-notice').textContent).toBe(message);
		expect($('#avpvh-at-notice').className).toContain('notice-error');
		expect($('#avpvh-at-start').disabled).toBe(false);
		expect($('#avpvh-at-upload').value).toBe(25);
	});
});

describe('settings', () => {
	const settings = {
		service_url: 'https://service.example',
		license_hint: '••••1234',
		provider: 'faster-whisper',
		default_model: 'medium',
		default_language: 'nl',
		chunk_minutes: 10,
		default_prompt: 'P',
		default_glossary: 'G',
		license_registered: true,
		ai_client_available: true,
		summary_api_url: '',
		summary_key_hint: '',
		summary_model: '',
		summary_procedure_prompt: 'SP',
		summary_content_prompt: 'SC',
		summary_registered: false
	};

	async function open(routes) {
		const booted = await boot({ routes: { 'GET settings': settings, ...routes } });
		booted.$('[data-tab="settings"]').click();
		await settle();
		return booted;
	}

	it('shows the saved settings', async () => {
		const { $ } = await open();

		expect($('#avpvh-at-url').value).toBe('https://service.example');
		expect($('#avpvh-at-key').placeholder).toBe('••••1234');
		expect($('.avpvh-at-settings').textContent).toContain('sleutel geregistreerd');
		expect($('.avpvh-at-settings').textContent).toContain('provider beschikbaar; deze route krijgt voorrang');
		expect($('.avpvh-at-settings').textContent).toContain('niet ingesteld of niet vereist');
		expect($('[data-tab="settings"]').classList.contains('active')).toBe(true);
	});

	it('shows fallbacks for missing values', async () => {
		const { $ } = await open({
			'GET settings': { ...settings, license_hint: '', license_registered: false, ai_client_available: false, summary_key_hint: '', summary_registered: true }
		});

		expect($('#avpvh-at-key').placeholder).toBe('Servicesleutel');
		expect($('#avpvh-at-summary-key').placeholder).toBe('API-key; leeg laten om de bestaande te behouden');
		expect($('.avpvh-at-settings').textContent).toContain('niet ingesteld');
		expect($('.avpvh-at-settings').textContent).toContain('nog geen geschikte connector geconfigureerd');
	});

	it('saves and validates the service key', async () => {
		const { $, api } = await open({
			'PUT settings': (body) => ({ ...settings, ...body, summary_configured: true }),
			'POST license/validate': { valid: true }
		});
		type($('#avpvh-at-summary-url'), 'https://llm.example/v1/chat/completions');
		type($('#avpvh-at-chunk-setting'), '15');

		$('#avpvh-at-save-settings').click();
		await settle();

		const sent = api.last('PUT settings').body;
		expect(sent.summary_api_url).toBe('https://llm.example/v1/chat/completions');
		expect(sent.chunk_minutes).toBe(15);
		expect(Object.keys(sent)).toHaveLength(13);
		expect($('#avpvh-at-license-result').textContent).toBe(' Instellingen opgeslagen; transcriptiesleutel geldig ✓');
		expect(globalThis.avpvhAudioTranscriptie.summaryConfigured).toBe(true);
		expect(globalThis.avpvhAudioTranscriptie.defaults.summary_api_url).toBe('https://llm.example/v1/chat/completions');
	});

	it('reports an invalid key, no key and errors', async () => {
		const { $, api } = await open({
			'PUT settings': settings,
			'POST license/validate': { valid: false }
		});
		$('#avpvh-at-save-settings').click();
		await settle();
		expect($('#avpvh-at-license-result').textContent).toBe(' Instellingen opgeslagen; transcriptiesleutel ongeldig');

		api.routes['PUT settings'] = { ...settings, license_registered: false };
		$('#avpvh-at-save-settings').click();
		await settle();
		expect($('#avpvh-at-license-result').textContent).toBe(' Instellingen opgeslagen');

		api.routes['PUT settings'] = FakeApi.fail(400, { message: 'Ongeldige URL' });
		$('#avpvh-at-save-settings').click();
		await settle();
		expect($('#avpvh-at-license-result').textContent).toBe(' Ongeldige URL');
	});

	it('shows a load error, and drops settings that arrive too late', async () => {
		let booted = await open({ 'GET settings': FakeApi.fail(403, { message: 'Geen toegang' }) });
		expect(booted.$('#avpvh-at-view').textContent).toBe('Geen toegang');

		booted = await boot({ routes: { 'GET settings': settings } });
		const release = booted.api.hold('GET settings');
		booted.$('[data-tab="settings"]').click();
		await settle();
		booted.$('[data-tab="jobs"]').click();
		release();
		await settle();
		expect(booted.$('.avpvh-at-settings')).toBeNull();
		expect(booted.$('.avpvh-at-jobs')).not.toBeNull();

		booted = await boot({ routes: { 'GET settings': FakeApi.fail(500, { message: 'Laat' }) } });
		const late = booted.api.hold('GET settings');
		booted.$('[data-tab="settings"]').click();
		await settle();
		booted.$('[data-tab="jobs"]').click();
		late();
		await settle();
		expect(booted.$('#avpvh-at-view').textContent).not.toContain('Laat');
	});
});
