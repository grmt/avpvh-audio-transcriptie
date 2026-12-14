import { beforeEach, describe, expect, it, vi } from 'vitest';

// Markup as rendered by AVPVH_AT_Plugin::render_shortcode().
function transcript({ from = 0, to = null, audio = true, edit = true, parts = false } = {}) {
	const rows = [
		['a', 0, 'Voorzitter', 'VVD', 'Welkom allen'],
		['b', 60, 'Anna', '', 'Dank u wel'],
		['c', 120, 'Voorzitter', 'VVD', 'Tot ziens'],
		['', 180, '', '', 'Zonder id']
	];
	return `<section class="avpvh-at-public" data-from="${from}"${null === to ? '' : ` data-to="${to}"`}>
		<header class="avpvh-at-public-header">
			${parts ? '<nav class="avpvh-at-public-parts"><a href="#deel-1" data-start="0">Deel 1</a><a href="#deel-2" data-start="100">Deel 2</a><a href="#deel-3">Geen start</a></nav>' : ''}
			${edit ? '<p class="avpvh-at-public-edit"><a href="https://example.org/wp-admin/admin.php?page=avpvh-audio-transcriptie&job=1">Bewerken</a></p>' : ''}
			${audio ? '<audio class="avpvh-at-public-player"></audio>' : ''}
			<input class="avpvh-at-public-search" type="search">
			<select class="avpvh-at-public-speaker"><option value=""></option><option>Voorzitter</option><option>Anna</option></select>
			<select class="avpvh-at-public-party"><option value=""></option><option>VVD</option></select>
		</header>
		<div class="avpvh-at-public-segments">
			${rows.map(([id, start, speaker, party, text]) => `<article class="avpvh-at-public-segment" data-id="${id}" data-start="${start}" data-speaker="${speaker}" data-party="${party}" data-search="${speaker} ${party} ${text}">
				<button type="button" class="avpvh-at-public-time">t</button><p>${text}</p></article>`).join('')}
		</div>
	</section>`;
}

async function load(html) {
	document.body.innerHTML = html;
	document.querySelectorAll('audio').forEach((audio) => {
		let time = 0;
		Object.defineProperty(audio, 'currentTime', { get: () => time, set: (value) => { time = value; }, configurable: true });
		audio.play = vi.fn();
		audio.pause = vi.fn();
	});
	vi.resetModules();
	await import('../../assets/frontend.js');
	return document.querySelector('.avpvh-at-public');
}

const rows = () => [...document.querySelectorAll('.avpvh-at-public-segment')];
const visible = () => rows().filter((row) => !row.hidden).map((row) => row.dataset.start);
const editHref = (root = document) => root.querySelector('.avpvh-at-public-edit a').href;

describe('public transcript', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('filters on search text, speaker and party together', async () => {
		const root = await load(transcript());
		const search = root.querySelector('.avpvh-at-public-search');
		const speaker = root.querySelector('.avpvh-at-public-speaker');
		const party = root.querySelector('.avpvh-at-public-party');

		search.value = '  DANK ';
		search.dispatchEvent(new Event('input'));
		expect(visible()).toEqual(['60']);

		search.value = '';
		search.dispatchEvent(new Event('input'));
		speaker.value = 'Voorzitter';
		speaker.dispatchEvent(new Event('change'));
		expect(visible()).toEqual(['0', '120']);

		speaker.value = '';
		speaker.dispatchEvent(new Event('change'));
		party.value = 'VVD';
		party.dispatchEvent(new Event('change'));
		expect(visible()).toEqual(['0', '120']);

		party.value = '';
		party.dispatchEvent(new Event('change'));
		expect(visible()).toEqual(['0', '60', '120', '180']);
	});

	it('plays a clicked fragment and points the editor link at it', async () => {
		const root = await load(transcript());
		const audio = root.querySelector('audio');

		rows()[1].querySelector('button').click();

		expect(audio.currentTime).toBe(60);
		expect(audio.play).toHaveBeenCalledOnce();
		expect(new URL(editHref()).searchParams.get('segment')).toBe('b');
		expect(new URL(editHref()).searchParams.get('job')).toBe('1');

		rows()[3].querySelector('button').click();
		expect(new URL(editHref()).searchParams.get('segment')).toBe('b', 'A fragment without ID leaves the link alone.');

		rows()[0].querySelector('button').click();
		expect(audio.currentTime).toBe(0);
	});

	it('follows playback with the editor link', async () => {
		const root = await load(transcript());
		const audio = root.querySelector('audio');

		audio.currentTime = 130;
		audio.dispatchEvent(new Event('timeupdate'));

		expect(new URL(editHref()).searchParams.get('segment')).toBe('c');
		expect(audio.pause).not.toHaveBeenCalled();
	});

	it('keeps a part player inside its range', async () => {
		const root = await load(transcript({ from: 60, to: 120 }));
		const audio = root.querySelector('audio');

		audio.dispatchEvent(new Event('play'));
		expect(audio.currentTime).toBe(60, 'Starting before the part jumps to its start.');

		audio.currentTime = 90;
		audio.dispatchEvent(new Event('play'));
		expect(audio.currentTime).toBe(90, 'Inside the part playback continues.');

		audio.currentTime = 120;
		audio.dispatchEvent(new Event('timeupdate'));
		expect(audio.pause).toHaveBeenCalledOnce();

		audio.dispatchEvent(new Event('play'));
		expect(audio.currentTime).toBe(60, 'Starting at the end replays the part.');
	});

	it('pauses the other players when one starts', async () => {
		await load(transcript() + transcript({ from: 100 }));
		const [first, second] = document.querySelectorAll('audio');

		second.dispatchEvent(new Event('play'));

		expect(first.pause).toHaveBeenCalledOnce();
		expect(second.pause).not.toHaveBeenCalled();
		expect(second.currentTime).toBe(100);
	});

	it('starts a transcript without a range at the beginning', async () => {
		const root = await load(transcript().replace(' data-from="0"', ''));
		const audio = root.querySelector('audio');
		audio.currentTime = 30;
		audio.dispatchEvent(new Event('play'));
		expect(audio.currentTime).toBe(30);
	});

	it('works without audio and without an editor link', async () => {
		const root = await load(transcript({ audio: false, edit: false, parts: true }));

		rows()[0].querySelector('button').click();
		root.querySelector('.avpvh-at-public-parts a').click();

		expect(root.querySelector('.avpvh-at-public-edit')).toBeNull();
	});

	it('jumps to a part below the sticky header and cues its audio', async () => {
		const root = await load(transcript({ parts: true }));
		const audio = root.querySelector('audio');
		const header = root.querySelector('.avpvh-at-public-header');
		Object.defineProperty(header, 'offsetHeight', { value: 180, configurable: true });

		const [, second, third] = root.querySelectorAll('.avpvh-at-public-parts a');
		second.click();

		expect(root.style.getPropertyValue('--avpvh-at-header')).toBe('180px');
		expect(audio.currentTime).toBe(100);
		expect(audio.play).not.toHaveBeenCalled();
		expect(new URL(editHref()).searchParams.get('segment')).toBe('c', 'The editor link goes to the part\'s first fragment.');

		third.click();
		expect(audio.currentTime).toBe(0, 'A link without a start goes to the beginning.');

		Object.defineProperty(header, 'offsetHeight', { value: 240, configurable: true });
		window.dispatchEvent(new Event('resize'));
		expect(root.style.getPropertyValue('--avpvh-at-header')).toBe('240px');
	});
});
