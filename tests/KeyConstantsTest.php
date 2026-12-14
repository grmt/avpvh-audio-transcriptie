<?php
/**
 * Service and LLM keys defined in wp-config.php. The constants cannot be
 * undefined, so this runs in its own process.
 *
 * @package AVPVH_Audio_Transcriptie
 */

namespace AVPVH_AT\Tests;

/**
 * @runTestsInSeparateProcesses
 * @preserveGlobalState disabled
 */
final class KeyConstantsTest extends RestTestCase {

	public function test_keys_from_wp_config_are_used_and_never_stored(): void {
		define( 'AVPVH_AT_LICENSE_KEY', 'config-service-key' );
		define( 'AVPVH_AT_SUMMARY_API_KEY', 'config-llm-key' );
		$this->configure( array( 'summary_api_key' => 'sk-saved' ) );

		$this->assertRestOk(
			$this->rest(
				'POST',
				'/settings',
				array(
					'service_url'     => self::SERVICE_URL,
					'license_key'     => 'typed-service-key',
					'summary_api_key' => 'typed-llm-key',
				)
			)
		);

		$saved = get_option( 'avpvh_at_settings' );
		$this->assertSame( '', $saved['license_key'] );
		$this->assertSame( '', $saved['summary_api_key'] );
		$settings = self::call( 'settings' );
		$this->assertSame( 'config-service-key', $settings['license_key'] );
		$this->assertSame( 'config-llm-key', $settings['summary_api_key'] );
	}
}
