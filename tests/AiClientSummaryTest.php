<?php
/**
 * Summaries through the WordPress AI Client.
 *
 * @package AVPVH_Audio_Transcriptie
 */

namespace AVPVH_AT\Tests;

final class AiClientSummaryTest extends RestTestCase {

	private int $id;

	public function set_up(): void {
		parent::set_up();
		AiTestProvider::reset( true );
		$this->id = $this->job(
			array(
				'segments' => array(
					self::segment(
						'a',
						65,
						'Welkom',
						array(
							'speaker' => 'Voorzitter',
							'party'   => 'VVD',
						)
					),
					self::segment( 'b', 120, 'Nagesprek' ),
				),
				'parts'    => array(
					array(
						'id'      => '1',
						'start'   => 0,
						'title'   => '',
						'summary' => '',
					),
					array(
						'id'      => '2',
						'start'   => 100,
						'title'   => 'Na',
						'summary' => '',
					),
				),
			)
		);
	}

	public function tear_down(): void {
		AiTestProvider::reset( false );
		parent::tear_down();
	}

	/** @param array<string, mixed> $params */
	private function summarize( array $params = array() ): \WP_REST_Response {
		return $this->rest( 'POST', '/jobs/' . $this->id . '/summary', $params );
	}

	public function test_the_ai_client_is_preferred_and_gets_both_prompts(): void {
		update_option( 'avpvh_at_settings', array( 'summary_api_url' => 'https://example.org/v1/chat/completions' ) );
		AiTestProvider::$reply = "Kern <b>\n\nTweede";

		$result = $this->assertRestOk(
			$this->summarize(
				array(
					'procedure_prompt' => 'Wees kort',
					'content_prompt'   => 'Begroting',
				)
			)
		);

		$this->assertSame( "<p>Kern &lt;b&gt;</p>\n<p>Tweede</p>\n", $result['summary'] );
		$this->assertSame( $result['summary'], $this->row( $this->id )->summary );
		$this->assertSame(
			array(
				'system' => 'Wees kort',
				'prompt' => "Inhoudelijke toelichting:\nBegroting\n\nTranscriptie:\n[00:01:05] Voorzitter (VVD): Welkom\n[00:02:00] Nagesprek",
			),
			AiTestProvider::$requests[0]
		);
		$this->assertSame( array(), $this->requests, 'The direct LLM API is not called.' );
	}

	public function test_without_a_procedural_prompt_there_is_no_system_instruction(): void {
		update_option(
			'avpvh_at_settings',
			array(
				'summary_procedure_prompt' => '',
				'summary_content_prompt'   => '',
			)
		);

		$this->assertRestOk( $this->summarize() );

		$this->assertNull( AiTestProvider::$requests[0]['system'] );
		$this->assertStringStartsWith( "Transcriptie:\n", AiTestProvider::$requests[0]['prompt'] );
	}

	public function test_a_part_summary_uses_the_ai_client(): void {
		$result = $this->assertRestOk( $this->summarize( array( 'part' => '2' ) ) );

		$this->assertSame( "<p>Samenvatting</p>\n", $result['parts'][1]['summary'] );
		$this->assertStringEndsWith( "Transcriptie:\n[00:02:00] Nagesprek", AiTestProvider::$requests[0]['prompt'] );
	}

	/** @return array<string, array{\Throwable}> */
	public static function provider_failures(): array {
		return array(
			'exception' => array( new \RuntimeException( 'Quota op' ) ),
			'error'     => array( new \Error( 'Quota op' ) ),
		);
	}

	/**
	 * @dataProvider provider_failures
	 */
	public function test_provider_failures_are_returned( \Throwable $failure ): void {
		AiTestProvider::$failure = $failure;

		foreach ( array( array(), array( 'part' => '1' ) ) as $params ) {
			$response = $this->summarize( $params );
			$this->assertSame( 500, $response->get_status() );
			$this->assertSame( 'prompt_builder_error', $response->get_data()['code'] );
			$this->assertSame( 'Quota op', $response->get_data()['message'] );
		}
		$this->assertNull( $this->row( $this->id )->summary, 'Nothing is stored.' );
	}

	public function test_an_empty_reply_is_an_error(): void {
		AiTestProvider::$reply = "  \n";
		$this->assertRestError( 502, 'avpvh_at_summary_empty', $this->summarize() );
		$this->assertRestError( 502, 'avpvh_at_summary_empty', $this->summarize( array( 'part' => '1' ) ) );
	}

	public function test_a_failing_availability_check_means_no_ai_client(): void {
		AiTestProvider::$availability_failure = new \Error( 'Kapotte provider' );

		$this->assertRestError( 400, 'avpvh_at_summary_not_configured', $this->summarize() );
		$this->assertFalse( $this->assertRestOk( $this->rest( 'GET', '/settings' ) )['ai_client_available'] );
	}

	public function test_an_unconfigured_provider_is_not_used(): void {
		AiTestProvider::$configured = false;
		$this->assertRestError( 400, 'avpvh_at_summary_not_configured', $this->summarize() );
	}
}
