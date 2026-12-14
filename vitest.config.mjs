import { defineConfig } from 'vitest/config';

// The admin and frontend scripts run in a browser: test them on jsdom.
export default defineConfig({
	test: {
		environment: 'jsdom',
		include: ['tests/js/**/*.test.js'],
		restoreMocks: true,
		coverage: {
			include: ['assets/**/*.js']
		}
	}
});
