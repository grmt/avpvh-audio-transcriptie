(() => {
	'use strict';

	document.querySelectorAll('.avpvh-at-public').forEach((transcript) => {
		const audio = transcript.querySelector('.avpvh-at-public-player');
		const search = transcript.querySelector('.avpvh-at-public-search');
		const speaker = transcript.querySelector('.avpvh-at-public-speaker');
		const party = transcript.querySelector('.avpvh-at-public-party');
		const rows = [...transcript.querySelectorAll('.avpvh-at-public-segment')];
		const editLink = transcript.querySelector('.avpvh-at-public-edit a');
		const from = Number(transcript.dataset.from) || 0;

		// The header's editor link follows the fragment last played or clicked.
		const remember = (row) => {
			if (editLink && row?.dataset.id) {
				const url = new URL(editLink.href);
				url.searchParams.set('segment', row.dataset.id);
				editLink.href = url.toString();
			}
		};
		const to = transcript.dataset.to === undefined ? Infinity : Number(transcript.dataset.to);

		if (audio) {
			// A part of a recording plays only its own range, and only one player plays at a time.
			audio.addEventListener('play', () => {
				if (audio.currentTime < from || audio.currentTime >= to) {
					audio.currentTime = from;
				}
				document.querySelectorAll('.avpvh-at-public-player').forEach((other) => {
					if (other !== audio) {
						other.pause();
					}
				});
			});
			audio.addEventListener('timeupdate', () => {
				if (audio.currentTime >= to) {
					audio.pause();
				}
				remember(rows.filter((row) => Number(row.dataset.start) <= audio.currentTime).pop());
			});
		}

		const filter = () => {
			const query = search.value.trim().toLocaleLowerCase();
			rows.forEach((row) => {
				row.hidden = Boolean(
					(query && !row.dataset.search.toLocaleLowerCase().includes(query)) ||
					(speaker.value && row.dataset.speaker !== speaker.value) ||
					(party.value && row.dataset.party !== party.value)
				);
			});
		};

		// Part links land below the sticky header and cue the audio at the part.
		const header = transcript.querySelector('.avpvh-at-public-header');
		const setHeaderHeight = () => transcript.style.setProperty('--avpvh-at-header', `${header.offsetHeight}px`);
		setHeaderHeight();
		window.addEventListener('resize', setHeaderHeight);
		transcript.querySelectorAll('.avpvh-at-public-parts a').forEach((link) => {
			link.addEventListener('click', () => {
				const start = Number(link.dataset.start) || 0;
				setHeaderHeight();
				remember(rows.find((row) => Number(row.dataset.start) >= start));
				if (audio) {
					audio.currentTime = start;
				}
			});
		});

		search.addEventListener('input', filter);
		speaker.addEventListener('change', filter);
		party.addEventListener('change', filter);
		rows.forEach((row) => {
			row.querySelector('.avpvh-at-public-time').addEventListener('click', () => {
				remember(row);
				if (!audio) {
					return;
				}
				audio.currentTime = Number(row.dataset.start) || 0;
				audio.play();
			});
		});
	});
})();
