// Loads assets/admin.js in jsdom with the globals WordPress provides
// (wp.i18n, the localized config) and a fake REST API behind fetch.
import { vi } from 'vitest';

const listeners = [];

/** Minimal sprintf for %d, %s and numbered %1$d / %2$s placeholders. */
function sprintf(format, ...args) {
	let next = 0;
	return String(format).replace(/%(?:(\d+)\$)?([ds])/g, (match, position, type) => {
		const value = position ? args[Number(position) - 1] : args[next++];
		return 'd' === type ? String(Math.trunc(Number(value))) : String(value);
	});
}

export function segment(id, start, text, extra = {}) {
	return { id, start, end: start + 5, text, speaker: '', party: '', ...extra };
}

export function job(fields = {}) {
	return {
		id: 7,
		title: 'Raadsvergadering',
		audio_name: 'raad.m4a',
		audio_url: 'https://example.org/raad.m4a',
		status: 'complete',
		progress: 100,
		duration: 300,
		summary: null,
		summary_pending: false,
		revision: 3,
		parts: [],
		segments: [
			segment('a', 0, 'Welkom allen', { speaker: 'Voorzitter', party: 'VVD' }),
			segment('b', 60, 'Dank u wel', { speaker: 'Anna', party: 'D66' }),
			segment('c', 120, 'De begroting', { speaker: 'Voorzitter', party: 'VVD' }),
			segment('d', 180, 'Tot ziens')
		],
		...fields
	};
}

/**
 * A fake REST API. Routes map "METHOD path" (path relative to the REST root,
 * query included) to a response body, a function (body, request) returning
 * one, or an Error-like { status, body } via api.fail().
 */
export class FakeApi {
	constructor(routes = {}) {
		this.routes = { ...routes };
		this.calls = [];
		this.pending = new Map();
	}

	static fail(status, body = {}) {
		return { __fail: true, status, body };
	}

	/** Makes the next request to a route wait until release() is called. */
	hold(key) {
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		this.pending.set(key, gate);
		return () => release();
	}

	last(key) {
		return [...this.calls].reverse().find((call) => call.key === key);
	}

	count(key) {
		return this.calls.filter((call) => call.key === key).length;
	}

	fetch = async (url, options = {}) => {
		const path = String(url).replace('https://example.org/wp-json/avpvh-audio-transcriptie/v1/', '');
		const method = options.method || 'GET';
		const key = `${method} ${path}`;
		const body = options.body ? JSON.parse(options.body) : null;
		this.calls.push({ key, body, headers: options.headers });
		if (this.pending.has(key)) {
			const gate = this.pending.get(key);
			this.pending.delete(key);
			await gate;
		}
		if (!(key in this.routes)) {
			return { ok: false, status: 404, text: async () => JSON.stringify({ message: `No route ${key}` }) };
		}
		let result = this.routes[key];
		if ('function' === typeof result) {
			result = result(body);
		}
		if (result?.__raw) {
			return { ok: result.status < 400, status: result.status, text: async () => result.text };
		}
		if (result?.__fail) {
			return { ok: false, status: result.status, text: async () => JSON.stringify(result.body) };
		}
		return { ok: true, status: 200, text: async () => (undefined === result ? '' : JSON.stringify(result)) };
	};
}

/** A fake XMLHttpRequest for the direct-to-service upload. */
export class FakeUpload {
	static instances = [];
	static outcome = { status: 200 };

	constructor() {
		this.headers = {};
		this.events = {};
		this.upload = { addEventListener: (name, callback) => { this.uploadProgress = callback; } };
		FakeUpload.instances.push(this);
	}

	open(method, url) {
		this.method = method;
		this.url = url;
	}

	setRequestHeader(name, value) {
		this.headers[name] = value;
	}

	addEventListener(name, callback) {
		this.events[name] = callback;
	}

	send(file) {
		this.file = file;
		const outcome = FakeUpload.outcome;
		queueMicrotask(() => {
			this.uploadProgress?.({ lengthComputable: true, loaded: 1, total: 4 });
			this.uploadProgress?.({ lengthComputable: false });
			if (outcome.error) {
				this.events.error();
				return;
			}
			this.status = outcome.status;
			this.events.load();
		});
	}
}

// jsdom has no media playback: keep the time and paused state per element.
function stubMedia() {
	const times = new WeakMap();
	Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
		get() {
			return times.get(this) ?? 0;
		},
		set(value) {
			times.set(this, value);
		},
		configurable: true
	});
	Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
		get() {
			return !this.playing;
		},
		configurable: true
	});
	HTMLMediaElement.prototype.play = vi.fn(function play() {
		this.playing = true;
	});
	HTMLMediaElement.prototype.pause = vi.fn(function pause() {
		this.playing = false;
	});
}

/**
 * Boots admin.js. Returns the app element, the fake API and helpers.
 *
 * @param {object} options
 * @param {object} options.routes   FakeApi routes.
 * @param {object} options.config   Overrides for avpvhAudioTranscriptie.
 * @param {string} options.search   window.location.search, e.g. "?job=7".
 */
export async function boot({ routes = {}, config = {}, search = '' } = {}) {
	listeners.splice(0).forEach(([type, callback]) => document.removeEventListener(type, callback));
	vi.clearAllTimers();
	document.body.innerHTML = '<div id="avpvh-at-app"></div>';
	window.history.replaceState(null, '', `/wp-admin/admin.php${search || '?page=avpvh-audio-transcriptie'}`);

	const api = new FakeApi({ 'GET jobs': [], ...routes });
	globalThis.fetch = vi.fn(api.fetch);
	globalThis.wp = { i18n: { __: (text) => text, _n: (single, plural, count) => (1 === count ? single : plural), sprintf } };
	globalThis.avpvhAudioTranscriptie = {
		root: 'https://example.org/wp-json/avpvh-audio-transcriptie/v1/',
		nonce: 'nonce-1',
		canManage: true,
		canEdit: true,
		canPublish: true,
		summaryConfigured: true,
		aiClientAvailable: false,
		defaults: { summary_procedure_prompt: 'Procedure', summary_content_prompt: 'Inhoud' },
		...config
	};
	globalThis.XMLHttpRequest = FakeUpload;
	FakeUpload.instances = [];
	FakeUpload.outcome = { status: 200 };
	stubMedia();
	window.confirm = vi.fn(() => true);
	Element.prototype.scrollIntoView = vi.fn();
	window.requestAnimationFrame = (callback) => callback();
	URL.createObjectURL = vi.fn(() => 'blob:export');
	URL.revokeObjectURL = vi.fn();

	// The script adds a document keydown listener on every load; keep the
	// listeners so the next boot can drop those of the previous instance.
	const add = document.addEventListener.bind(document);
	const spy = vi.spyOn(document, 'addEventListener').mockImplementation((type, callback, options) => {
		listeners.push([type, callback]);
		add(type, callback, options);
	});
	vi.resetModules();
	await import('../../assets/admin.js');
	spy.mockRestore();
	await settle();

	const app = document.querySelector('#avpvh-at-app');
	return { app, api, $: (selector) => app.querySelector(selector), $$: (selector) => [...app.querySelectorAll(selector)] };
}

/** Lets pending promises and the given timer time run. */
export async function settle(ms = 0) {
	await vi.advanceTimersByTimeAsync(ms);
}

export function type(element, value) {
	element.value = value;
	element.dispatchEvent(new Event('input', { bubbles: true }));
}

export function key(target, options) {
	const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...options });
	target.dispatchEvent(event);
	return event;
}

export function toggle(details, open = true) {
	details.open = open;
	details.dispatchEvent(new Event('toggle'));
}
