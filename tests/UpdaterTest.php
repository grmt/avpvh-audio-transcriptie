<?php
/**
 * Updates from GitHub releases.
 *
 * @package AVPVH_Audio_Transcriptie
 */

namespace AVPVH_AT\Tests;

use AVPVH_AT_Updater;

final class UpdaterTest extends TestCase {

	private const API_URL = 'https://api.github.com/repos/grmt/avpvh-audio-transcriptie/releases/latest';

	private const ZIP_URL = 'https://github.com/grmt/avpvh-audio-transcriptie/releases/download/v9.1.0/avpvh-audio-transcriptie.zip';

	/** @var array<string, mixed>|null Fake GitHub answer; null fails the request. */
	private ?array $release = null;

	private int $status = 200;

	private int $requests = 0;

	public function set_up(): void {
		parent::set_up();
		AVPVH_AT_Updater::clear_cache();
		$this->release = $this->github_release();
		add_filter( 'pre_http_request', array( $this, 'fake_github' ), 10, 3 );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_github' ), 10 );
		parent::tear_down();
	}

	/**
	 * @param mixed                $preempt Earlier result.
	 * @param array<string, mixed> $args    Request arguments.
	 * @param string               $url     Request URL.
	 * @return mixed
	 */
	public function fake_github( mixed $preempt, array $args, string $url ): mixed {
		if ( self::API_URL !== $url ) {
			return $preempt;
		}
		++$this->requests;
		if ( null === $this->release ) {
			return new \WP_Error( 'http_request_failed', 'offline' );
		}
		return array(
			'headers'  => array(),
			'body'     => (string) wp_json_encode( $this->release ),
			'response' => array(
				'code'    => $this->status,
				'message' => 'OK',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	}

	/**
	 * @param array<string, mixed> $changes Fields to override.
	 * @return array<string, mixed>
	 */
	private function github_release( array $changes = array() ): array {
		return array_merge(
			array(
				'tag_name'     => 'v9.1.0',
				'draft'        => false,
				'prerelease'   => false,
				'html_url'     => 'https://github.com/grmt/avpvh-audio-transcriptie/releases/tag/v9.1.0',
				'body'         => "## What's Changed\n* <b>Fix</b> search",
				'published_at' => '2026-12-14T10:00:00Z',
				'assets'       => array(
					array(
						'name'                 => 'source.tar.gz',
						'browser_download_url' => 'https://example.org/source.tar.gz',
					),
					array(
						'name'                 => 'avpvh-audio-transcriptie.zip',
						'browser_download_url' => self::ZIP_URL,
					),
				),
			),
			$changes
		);
	}

	/** @return mixed */
	private function check() {
		return AVPVH_AT_Updater::check_update( false, array(), plugin_basename( AVPVH_AT_FILE ) );
	}

	public function test_hooks_and_update_uri_are_in_place(): void {
		// The plugin registered them on plugins_loaded; again here, so coverage sees it.
		AVPVH_AT_Updater::init();
		$this->assertNotFalse( has_filter( 'update_plugins_github.com', array( AVPVH_AT_Updater::class, 'check_update' ) ) );
		$this->assertNotFalse( has_filter( 'plugins_api', array( AVPVH_AT_Updater::class, 'plugin_info' ) ) );
		$header = get_file_data( AVPVH_AT_FILE, array( 'uri' => 'Update URI' ) );
		$this->assertSame( 'https://github.com/grmt/avpvh-audio-transcriptie', $header['uri'] );
	}

	public function test_latest_release_becomes_an_update(): void {
		$update = $this->check();

		$this->assertIsArray( $update );
		$this->assertSame( '9.1.0', $update['version'] );
		$this->assertSame( self::ZIP_URL, $update['package'] );
		$this->assertSame( 'https://github.com/grmt/avpvh-audio-transcriptie/releases/tag/v9.1.0', $update['url'] );
		$this->assertSame( '8.4', $update['requires_php'] );
	}

	public function test_other_plugins_are_left_alone(): void {
		$this->assertSame( 'earlier', AVPVH_AT_Updater::check_update( 'earlier', array(), 'other/other.php' ) );
		$this->assertSame( 0, $this->requests );
	}

	public function test_release_is_cached(): void {
		$this->check();
		$this->check();
		$this->assertSame( 1, $this->requests );

		AVPVH_AT_Updater::clear_cache();
		$this->check();
		$this->assertSame( 2, $this->requests );
	}

	public function test_failed_lookup_is_cached_and_gives_no_update(): void {
		$this->release = null;
		$this->assertFalse( $this->check() );
		$this->assertFalse( $this->check() );
		$this->assertSame( 1, $this->requests );
	}

	/**
	 * @return array<string, array{0: array<string, mixed>, 1: int}>
	 */
	public static function unusable_releases(): array {
		return array(
			'not found'        => array( array(), 404 ),
			'draft'            => array( array( 'draft' => true ), 200 ),
			'pre-release'      => array( array( 'prerelease' => true ), 200 ),
			'odd tag'          => array( array( 'tag_name' => 'nightly' ), 200 ),
			'no plugin ZIP'    => array( array( 'assets' => array() ), 200 ),
			'ZIP elsewhere'    => array(
				array(
					'assets' => array(
						array(
							'name'                 => 'avpvh-audio-transcriptie.zip',
							'browser_download_url' => 'https://example.org/avpvh-audio-transcriptie.zip',
						),
					),
				),
				200,
			),
		);
	}

	/**
	 * @dataProvider unusable_releases
	 *
	 * @param array<string, mixed> $changes Release fields to override.
	 * @param int                  $status  HTTP status.
	 */
	public function test_unusable_release_gives_no_update( array $changes, int $status ): void {
		$this->release = $this->github_release( $changes );
		$this->status  = $status;
		$this->assertFalse( $this->check() );
	}

	public function test_details_dialog_shows_the_release_notes_escaped(): void {
		$slug = dirname( plugin_basename( AVPVH_AT_FILE ) );
		$info = AVPVH_AT_Updater::plugin_info( false, 'plugin_information', (object) array( 'slug' => $slug ) );

		$this->assertIsObject( $info );
		$this->assertSame( '9.1.0', $info->version );
		$this->assertSame( self::ZIP_URL, $info->download_link );
		$this->assertStringContainsString( '&lt;b&gt;Fix&lt;/b&gt;', $info->sections['changelog'] );
		$this->assertStringNotContainsString( '<b>', $info->sections['changelog'] );

		$this->assertFalse( AVPVH_AT_Updater::plugin_info( false, 'plugin_information', (object) array( 'slug' => 'other' ) ) );

		AVPVH_AT_Updater::clear_cache();
		$this->release = null;
		$this->assertFalse( AVPVH_AT_Updater::plugin_info( false, 'plugin_information', (object) array( 'slug' => $slug ) ) );
		$this->assertFalse( AVPVH_AT_Updater::plugin_info( false, 'query_plugins', (object) array( 'slug' => $slug ) ) );
	}

	/**
	 * Runs core's own update check with this plugin installed at the given version.
	 *
	 * @param string $installed Installed version.
	 * @return object The update_plugins transient.
	 */
	private function core_update_check( string $installed ): object {
		require_once ABSPATH . 'wp-admin/includes/plugin.php';
		$plugin = plugin_basename( AVPVH_AT_FILE );
		$data   = get_plugin_data( AVPVH_AT_FILE, false, false );
		$data['Version'] = $installed;
		wp_cache_set( 'plugins', array( '' => array( $plugin => $data ) ), 'plugins' );
		delete_site_transient( 'update_plugins' );

		// WordPress.org knows nothing about this plugin.
		$wporg = static function ( $preempt, $args, $url ) {
			if ( ! str_contains( $url, 'api.wordpress.org/plugins/update-check' ) ) {
				return $preempt;
			}
			return array(
				'headers'  => array(),
				'body'     => '{"plugins":[],"translations":[],"no_update":[]}',
				'response' => array(
					'code'    => 200,
					'message' => 'OK',
				),
				'cookies'  => array(),
				'filename' => null,
			);
		};
		remove_filter( 'pre_http_request', array( $this, 'fake_github' ), 10 );
		add_filter( 'pre_http_request', $wporg, 10, 3 );
		add_filter( 'pre_http_request', array( $this, 'fake_github' ), 11, 3 );
		wp_update_plugins();
		remove_filter( 'pre_http_request', $wporg, 10 );

		$transient = get_site_transient( 'update_plugins' );
		$this->assertIsObject( $transient );
		return $transient;
	}

	public function test_wordpress_lists_a_newer_release_as_update(): void {
		$plugin    = plugin_basename( AVPVH_AT_FILE );
		$transient = $this->core_update_check( '0.8.3' );

		$this->assertArrayHasKey( $plugin, $transient->response );
		$this->assertSame( '9.1.0', $transient->response[ $plugin ]->new_version );
		$this->assertSame( self::ZIP_URL, $transient->response[ $plugin ]->package );
	}

	public function test_wordpress_lists_no_update_for_the_installed_release(): void {
		$plugin    = plugin_basename( AVPVH_AT_FILE );
		$transient = $this->core_update_check( '9.1.0' );

		$this->assertArrayNotHasKey( $plugin, $transient->response );
		$this->assertArrayHasKey( $plugin, $transient->no_update );
	}
}
