<?php
/**
 * Updates from GitHub releases.
 *
 * @package AVPVH_Audio_Transcriptie
 */

defined( 'ABSPATH' ) || exit;

/**
 * Offers the newest GitHub release as a normal plugin update.
 *
 * The plugin header's Update URI points at github.com, so WordPress asks the
 * update_plugins_github.com filter instead of WordPress.org. The release
 * workflow attaches the installable ZIP to every release tagged vX.Y.Z.
 */
final class AVPVH_AT_Updater {

	/** GitHub repository that publishes the releases. */
	public const REPOSITORY = 'grmt/avpvh-audio-transcriptie';

	/** Release asset holding the installable plugin. */
	private const ASSET = 'avpvh-audio-transcriptie.zip';

	/** Transient caching the latest release, or a failed lookup. */
	public const CACHE_KEY = 'avpvh_at_latest_release';

	/** How long a found release is cached. */
	private const CACHE_TTL = 6 * HOUR_IN_SECONDS;

	/** How long a failed lookup waits before trying again. */
	private const FAILURE_TTL = HOUR_IN_SECONDS;

	/**
	 * Registers the update hooks.
	 *
	 * @return void
	 */
	public static function init(): void {
		add_filter( 'update_plugins_github.com', array( self::class, 'check_update' ), 10, 3 );
		add_filter( 'plugins_api', array( self::class, 'plugin_info' ), 10, 3 );
		add_action( 'upgrader_process_complete', array( self::class, 'clear_cache' ), 10, 0 );
	}

	/**
	 * Returns update data for this plugin.
	 *
	 * WordPress compares the returned version with the installed one.
	 *
	 * @param mixed                $update      Update data from an earlier filter, or false.
	 * @param array<string, mixed> $plugin_data Plugin header data.
	 * @param string               $plugin_file Plugin basename.
	 * @return mixed
	 */
	public static function check_update( mixed $update, array $plugin_data, string $plugin_file ): mixed { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundBeforeLastUsed -- Required filter signature.
		if ( plugin_basename( AVPVH_AT_FILE ) !== $plugin_file ) {
			return $update;
		}
		$release = self::latest_release();
		if ( null === $release ) {
			return $update;
		}
		return array(
			'slug'         => dirname( $plugin_file ),
			'version'      => $release['version'],
			'url'          => $release['url'],
			'package'      => $release['package'],
			'requires_php' => '8.4',
		);
	}

	/**
	 * Fills the "View details" dialog for this plugin.
	 *
	 * @param mixed  $result Result from an earlier filter, or false.
	 * @param string $action plugins_api action.
	 * @param mixed  $args   Request arguments.
	 * @return mixed
	 */
	public static function plugin_info( mixed $result, string $action, mixed $args ): mixed {
		$slug = dirname( plugin_basename( AVPVH_AT_FILE ) );
		if ( 'plugin_information' !== $action || ! is_object( $args ) || ! isset( $args->slug ) || $slug !== $args->slug ) {
			return $result;
		}
		$release = self::latest_release();
		if ( null === $release ) {
			return $result;
		}
		$notes = '' !== $release['notes'] ? '<pre>' . esc_html( $release['notes'] ) . '</pre>' : '';
		return (object) array(
			'name'          => 'AVPVH Audio Transcriptie',
			'slug'          => $slug,
			'version'       => $release['version'],
			'author'        => 'AVPVH',
			'homepage'      => 'https://github.com/' . self::REPOSITORY,
			'requires_php'  => '8.4',
			'last_updated'  => $release['published'],
			'download_link' => $release['package'],
			'sections'      => array(
				'changelog' => $notes . '<p><a href="' . esc_url( $release['url'] ) . '">' . esc_html__( 'Bekijk de release op GitHub', 'avpvh-audio-transcriptie' ) . '</a></p>',
			),
		);
	}

	/**
	 * Forgets the cached release, so the next check asks GitHub again.
	 *
	 * @return void
	 */
	public static function clear_cache(): void {
		delete_site_transient( self::CACHE_KEY );
	}

	/**
	 * Returns the latest published release that carries the plugin ZIP.
	 *
	 * @return array{version: string, package: string, url: string, notes: string, published: string}|null
	 */
	private static function latest_release(): ?array {
		$cached = get_site_transient( self::CACHE_KEY );
		if ( is_array( $cached ) ) {
			return isset( $cached['version'] ) ? $cached : null;
		}

		$release = self::fetch_release();
		set_site_transient( self::CACHE_KEY, $release ?? array( 'failed' => true ), null === $release ? self::FAILURE_TTL : self::CACHE_TTL );
		return $release;
	}

	/**
	 * Asks GitHub for the latest release.
	 *
	 * @return array{version: string, package: string, url: string, notes: string, published: string}|null
	 */
	private static function fetch_release(): ?array {
		$response = wp_remote_get(
			'https://api.github.com/repos/' . self::REPOSITORY . '/releases/latest',
			array(
				'timeout' => 10,
				'headers' => array(
					'Accept'               => 'application/vnd.github+json',
					'X-GitHub-Api-Version' => '2022-11-28',
				),
			)
		);
		if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
			return null;
		}
		$data = json_decode( wp_remote_retrieve_body( $response ), true );
		if ( ! is_array( $data ) || ! empty( $data['draft'] ) || ! empty( $data['prerelease'] ) ) {
			return null;
		}

		$version = ltrim( (string) ( $data['tag_name'] ?? '' ), 'vV' );
		if ( 1 !== preg_match( '/^\d+(\.\d+){0,3}$/', $version ) ) {
			return null;
		}

		$package = '';
		foreach ( (array) ( $data['assets'] ?? array() ) as $asset ) {
			if ( is_array( $asset ) && self::ASSET === ( $asset['name'] ?? '' ) ) {
				$package = (string) ( $asset['browser_download_url'] ?? '' );
				break;
			}
		}
		if ( ! str_starts_with( $package, 'https://github.com/' . self::REPOSITORY . '/releases/download/' ) ) {
			return null;
		}

		return array(
			'version'   => $version,
			'package'   => $package,
			'url'       => esc_url_raw( (string) ( $data['html_url'] ?? 'https://github.com/' . self::REPOSITORY . '/releases' ) ),
			'notes'     => (string) ( $data['body'] ?? '' ),
			'published' => (string) ( $data['published_at'] ?? '' ),
		);
	}
}
