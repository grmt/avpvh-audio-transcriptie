import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, boot, job, settle, toggle, type } from './admin-harness.js';

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
	vi.useRealTimers();
});

const twoParts = [
	{ id: '1', start: 0, title: '', summary: '' },
	{ id: '2', start: 120, title: 'Nagesprek', summary: '<p>Na</p>' }
];

/** The server side of PUT parts: sorted, numbered, the first at 0, one part = none. */
function saveParts(body) {
	const parts = [...body.parts].sort((left, right) => left.start - right.start);
	let next = 1 + Math.max(0, ...parts.map((part) => Number(part.id) || 0));
	const saved = parts.map((part) => ({ ...part, id: part.id || String(next++), summary: twoParts.find((item) => item.id === part.id)?.summary || '' }));
	return { parts: saved.length > 1 ? saved : [] };
}

async function editor({ parts = [], routes = {}, config = {}, fields = {} } = {}) {
	const booted = await boot({
		search: '?page=avpvh-audio-transcriptie&job=7',
		config,
		routes: {
			'GET jobs/7': job({ parts, ...fields }),
			'PUT jobs/7/parts': saveParts,
			'PUT jobs/7/segments': (body) => ({ revision: body.revision + 1 }),
			...routes
		}
	});
	return {
		...booted,
		row: (id) => booted.$(`.avpvh-at-segment[data-id="${id}"]`),
		breaks: () => booted.$$('.avpvh-at-part-break').map((element) => element.textContent.replace(/\s+/g, ' ').trim()),
		panelParts: () => booted.$$('.avpvh-at-part')
	};
}

describe('parts in the editor', () => {
	it('explains how to split when there are no parts', async () => {
		const { $, breaks } = await editor();
		expect($('#avpvh-at-part-nav').hidden).toBe(true);
		expect($('#avpvh-at-parts-count').textContent).toBe('');
		expect($('#avpvh-at-parts-panel .avpvh-at-panel-body').textContent).toContain('Klik bij een fragment op ✂');
		expect(breaks()).toEqual([]);
	});

	it('splits at a fragment: the first split also makes part 1', async () => {
		const { $, api, row, breaks, panelParts } = await editor();

		row('c').querySelector('.avpvh-at-split-row').click();
		await settle();

		expect(api.last('PUT jobs/7/parts').body).toEqual({ parts: [{ id: '', start: 0, title: '' }, { id: '', start: 120, title: '' }] });
		expect(breaks()).toEqual(['Deel 1 00:00:00 – 00:02:00', 'Deel 2 00:02:00 – 00:05:00']);
		expect($('#avpvh-at-parts-count').textContent).toBe('(2)');
		expect(panelParts()).toHaveLength(2);
		expect(panelParts()[1].textContent).toContain('00:02:00 – 00:05:00 · 2 fragmenten');
		expect(panelParts()[1].querySelector('code').textContent).toBe('[avpvh_audio_transcriptie id="7" part="2" summary="1"]');
		expect(panelParts()[0].querySelector('.avpvh-at-part-remove')).toBeNull('The first part has no split to remove.');
	});

	it('refuses to split where a part already starts', async () => {
		let booted = await editor();
		booted.row('a').querySelector('.avpvh-at-split-row').click();
		await settle();
		expect(booted.$('#avpvh-at-notice').textContent).toBe('Hier begint al een deel.');
		expect(booted.api.count('PUT jobs/7/parts')).toBe(0);

		booted = await editor({ parts: twoParts });
		booted.row('c').querySelector('.avpvh-at-split-row').click();
		await settle();
		expect(booted.api.count('PUT jobs/7/parts')).toBe(0);
	});

	it('adds a split to existing parts', async () => {
		const { api, row } = await editor({ parts: twoParts });
		row('b').querySelector('.avpvh-at-split-row').click();
		await settle();
		expect(api.last('PUT jobs/7/parts').body.parts).toEqual([
			{ id: '1', start: 0, title: '' },
			{ id: '2', start: 120, title: 'Nagesprek' },
			{ id: '', start: 60, title: '' }
		]);
	});

	it('jumps to a part from the navigation and from the panel', async () => {
		const { $, $$, row } = await editor({ parts: twoParts });
		const player = $('#avpvh-at-player');

		const nav = $$('#avpvh-at-part-nav button');
		expect(nav.map((button) => button.textContent)).toEqual(['Deel 1', 'Nagesprek']);
		nav[1].click();
		expect(row('c').classList.contains('is-current')).toBe(true);
		expect(player.currentTime).toBe(120);

		$$('.avpvh-at-part-go')[0].click();
		expect(row('a').classList.contains('is-current')).toBe(true);
	});

	it('does not jump to an empty part', async () => {
		const { $$, row } = await editor({ parts: [...twoParts, { id: '3', start: 400, title: 'Leeg', summary: '' }] });
		$$('#avpvh-at-part-nav button')[2].click();
		expect(row('a').classList.contains('is-current')).toBe(true);
	});

	it('saves a part name after typing stops, without redrawing the panel', async () => {
		const { $$, api } = await editor({ parts: twoParts });
		const input = $$('.avpvh-at-part-title')[0];
		input.focus();
		type(input, 'Hoofd');
		type(input, 'Hoofdbespreking');
		await settle(699);
		expect(api.count('PUT jobs/7/parts')).toBe(0);
		await settle(1);

		expect(api.last('PUT jobs/7/parts').body.parts[0]).toEqual({ id: '1', start: 0, title: 'Hoofdbespreking' });
		expect(document.activeElement).toBe(input, 'The field being typed in stays.');
		expect($$('#avpvh-at-part-nav button')[0].textContent).toBe('Hoofdbespreking');
		expect($$('.avpvh-at-part-break strong')[0].textContent).toBe('Hoofdbespreking');
	});

	it('removes a split', async () => {
		const { api, breaks, $ } = await editor({ parts: twoParts });
		document.querySelector('.avpvh-at-part-remove').click();
		await settle();
		expect(api.last('PUT jobs/7/parts').body.parts).toEqual([{ id: '1', start: 0, title: '' }]);
		expect(breaks()).toEqual([]);
		expect($('#avpvh-at-part-nav').hidden).toBe(true);
	});

	it('reports a failed save and ignores one for a closed job', async () => {
		let booted = await editor({ routes: { 'PUT jobs/7/parts': FakeApi.fail(400, { message: 'Ongeldige delen.' }) } });
		booted.row('c').querySelector('.avpvh-at-split-row').click();
		await settle();
		expect(booted.$('#avpvh-at-notice').textContent).toBe('Ongeldige delen.');

		booted = await editor();
		const release = booted.api.hold('PUT jobs/7/parts');
		booted.row('c').querySelector('.avpvh-at-split-row').click();
		await settle();
		booted.$('#avpvh-at-back').click();
		await settle();
		release();
		await settle();
		expect(booted.$('.avpvh-at-jobs')).not.toBeNull();
	});

	it('ignores a split on a fragment that is gone', async () => {
		const { row, api } = await editor({ fields: { status: 'transcribing' } });
		const button = row('c').querySelector('.avpvh-at-split-row');
		api.routes['GET jobs/7'] = job({ status: 'transcribing', segments: job().segments.filter((item) => 'c' !== item.id) });
		await settle(3000);
		button.click();
		await settle();
		expect(api.count('PUT jobs/7/parts')).toBe(0);
	});

	it('shows parts read-only to readers', async () => {
		const { $, $$ } = await editor({ parts: twoParts, config: { canEdit: false } });
		expect($('#avpvh-at-parts-panel').hidden).toBe(false);
		expect($$('.avpvh-at-part-title')[0].readOnly).toBe(true);
		expect($('.avpvh-at-part-remove')).toBeNull();
		expect($('.avpvh-at-part-summary')).toBeNull();
		type($$('.avpvh-at-part-title')[0], 'Niet opslaan');
		await settle(1000);
	});

	it('handles a job from an older server without parts', async () => {
		const { $ } = await editor({ fields: { parts: undefined }, config: { canEdit: false } });
		expect($('#avpvh-at-parts-panel').hidden).toBe(true);
		expect($('#avpvh-at-part-nav').hidden).toBe(true);

		const editable = await editor({ fields: { parts: undefined } });
		editable.row('c').querySelector('.avpvh-at-split-row').click();
		await settle();
		expect(editable.api.last('PUT jobs/7/parts').body.parts).toHaveLength(2);
	});

	it('hides the parts panel from readers when there are none', async () => {
		const { $ } = await editor({ config: { canEdit: false } });
		expect($('#avpvh-at-parts-panel').hidden).toBe(true);
	});

	it('shows times with an unknown duration', async () => {
		const { breaks } = await editor({ parts: twoParts, fields: { duration: null } });
		expect(breaks()[1]).toBe('Nagesprek 00:02:00 – 00:00:00');
	});

	it('escapes selectors without CSS.escape', async () => {
		const escape = window.CSS.escape;
		window.CSS.escape = undefined;
		try {
			const { $$ } = await editor({ parts: [{ id: '1', start: 0, title: '' }, { id: '2"x', start: 120, title: 'B', summary: '' }] });
			type($$('.avpvh-at-part-title')[1], 'Nieuw');
			await settle(700);
			expect($$('#avpvh-at-part-nav button')[1].textContent).toBe('Nieuw');
		} finally {
			window.CSS.escape = escape;
		}
	});
});

describe('part summaries', () => {
	it('summarizes one part with the prompts from the summary form', async () => {
		const { $, $$, api, row } = await editor({
			parts: twoParts,
			config: { aiClientAvailable: true },
			routes: { 'POST jobs/7/summary': { summary: '<p>Deel 1</p>', parts: [{ ...twoParts[0], summary: '<p>Deel 1</p>' }, twoParts[1]] } }
		});
		expect($$('.avpvh-at-part-summary').map((button) => button.textContent)).toEqual(['Samenvatting maken', 'Samenvatting opnieuw maken']);
		toggle($('#avpvh-at-summary-panel'));
		type($('#avpvh-at-summary-content'), 'Alleen de claims');
		type(row('a').querySelector('textarea'), 'Gewijzigd');

		$$('.avpvh-at-part-summary')[0].click();
		await settle();

		expect(api.count('PUT jobs/7/segments')).toBe(1, 'Pending edits are saved first.');
		expect(api.last('POST jobs/7/summary').body).toEqual({ part: '1', procedure_prompt: 'Procedure', content_prompt: 'Alleen de claims' });
		expect($$('.avpvh-at-part')[0].querySelector('.avpvh-at-summary-result').innerHTML).toBe('<p>Deel 1</p>');
	});

	it('sends empty prompts when the summary form was never opened', async () => {
		const { $$, api } = await editor({
			parts: twoParts,
			config: { defaults: { summary_api_url: 'https://llm.example' } },
			routes: { 'POST jobs/7/summary': { parts: twoParts } }
		});
		$$('.avpvh-at-part-summary')[1].click();
		await settle();
		expect(api.last('POST jobs/7/summary').body).toEqual({ part: '2', procedure_prompt: '', content_prompt: '' });
	});

	it('shows an error next to the part and allows a retry', async () => {
		const { $$ } = await editor({ parts: twoParts, config: { aiClientAvailable: true }, routes: { 'POST jobs/7/summary': FakeApi.fail(400, { message: 'Geen route' }) } });
		const button = $$('.avpvh-at-part-summary')[1];
		button.click();
		await settle();
		expect($$('.avpvh-at-part-result')[1].textContent).toBe(' Geen route');
		expect(button.disabled).toBe(false);
	});

	it('ignores a part summary for a closed job', async () => {
		const { $, $$, api } = await editor({ parts: twoParts, config: { aiClientAvailable: true }, routes: { 'POST jobs/7/summary': { parts: twoParts } } });
		const release = api.hold('POST jobs/7/summary');
		$$('.avpvh-at-part-summary')[0].click();
		await settle();
		$('#avpvh-at-back').click();
		await settle();
		release();
		await settle();
		expect($('.avpvh-at-jobs')).not.toBeNull();
	});

	it('explains that part summaries need the AI Client or an LLM API', async () => {
		const { $, $$ } = await editor({ parts: twoParts });
		expect($$('.avpvh-at-part-summary')).toHaveLength(0);
		expect($('#avpvh-at-parts-panel').textContent).toContain('Samenvattingen per deel vragen de WordPress AI Client of een directe LLM-API');
	});
});
