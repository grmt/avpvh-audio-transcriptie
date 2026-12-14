<?php
/**
 * Splitting a transcript into named parts with their own summaries.
 *
 * @package AVPVH_Audio_Transcriptie
 */

namespace AVPVH_AT\Tests;

final class PartsTest extends RestTestCase {

	private const API_URL = 'https://example.org/v1/chat/completions';

	private int $id;

	public function set_up(): void {
		parent::set_up();
		$this->id = $this->job(
			array(
				'title'    => 'Gesprek',
				'duration' => 7719,
				'summary'  => '<p>Hele opname</p>',
				'segments' => array(
					self::segment( 'a', 0, 'Opening' ),
					self::segment( 'b', 6464, 'Tot ziens' ),
					self::segment( 'c', 6490, 'Nagesprek' ),
					self::segment( 'd', 7700, 'Einde' ),
				),
			)
		);
	}

	/** @param array<int, array<string, mixed>> $parts */
	private function save( array $parts ): \WP_REST_Response {
		return $this->rest( 'PUT', '/jobs/' . $this->id . '/parts', array( 'parts' => $parts ) );
	}

	/** @return array<int, array<string, mixed>> */
	private function split(): array {
		return $this->assertRestOk(
			$this->save(
				array(
					array(
						'id'    => '',
						'start' => 6490,
						'title' => 'Nagesprek <b>',
					),
					array(
						'id'    => '',
						'start' => 12,
						'title' => '',
					),
				)
			)
		)['parts'];
	}

	public function test_parts_are_sorted_numbered_and_start_at_zero(): void {
		$parts = $this->split();

		$this->assertSame(
			array(
				array(
					'id'      => '1',
					'start'   => 0.0,
					'title'   => '',
					'summary' => '',
				),
				array(
					'id'      => '2',
					'start'   => 6490.0,
					'title'   => 'Nagesprek',
					'summary' => '',
				),
			),
			$parts
		);
		$this->assertSame( $parts, $this->assertRestOk( $this->rest( 'GET', '/jobs/' . $this->id ) )['parts'] );
	}

	public function test_ids_and_summaries_survive_new_splits(): void {
		global $wpdb;
		$parts                 = $this->split();
		$parts[1]['summary']   = '<p>Na</p>';
		$wpdb->update( $wpdb->prefix . 'avpvh_at_jobs', array( 'parts' => wp_json_encode( $parts ) ), array( 'id' => $this->id ) );

		$parts[] = array(
			'id'    => '',
			'start' => 7700,
			'title' => 'Slot',
		);
		$parts[] = array(
			'id'    => '2',
			'start' => 7700,
			'title' => 'Dubbel',
		);
		$saved = $this->assertRestOk( $this->save( $parts ) )['parts'];

		$this->assertSame( array( '1', '2', '3' ), array_column( $saved, 'id' ) );
		$this->assertSame( '<p>Na</p>', $saved[1]['summary'], 'Summaries are kept by ID, not taken from the request.' );
		$this->assertSame( 'Slot', $saved[2]['title'], 'The first part at a given start wins.' );
	}

	public function test_invalid_part_entries_are_skipped(): void {
		$parts = $this->assertRestOk(
			$this->save(
				array(
					'x',
					array( 'title' => 'Zonder start' ),
					array( 'start' => 'later' ),
					array( 'start' => 30 ),
					array( 'start' => '6490.5' ),
				)
			)
		)['parts'];

		$this->assertSame( array( 0.0, 6490.5 ), array_column( $parts, 'start' ) );
	}

	public function test_one_part_means_no_split(): void {
		$this->split();
		$this->assertSame( array(), $this->assertRestOk( $this->save( array( array( 'id' => '1', 'start' => 0 ) ) ) )['parts'] );
		$this->assertNull( $this->row( $this->id )->parts );
	}

	public function test_invalid_parts_are_rejected(): void {
		$this->assertRestError( 400, 'avpvh_at_bad_parts', $this->save( array() + array_fill( 0, 101, array( 'start' => 1 ) ) ) );
		$this->assertRestError( 400, 'avpvh_at_bad_parts', $this->rest( 'PUT', '/jobs/' . $this->id . '/parts', array( 'parts' => 'x' ) ) );
		$this->as( 'subscriber' );
		$this->assertSame( 403, $this->save( array() )->get_status() );
	}

	public function test_part_summary_uses_only_that_part(): void {
		$this->split();
		update_option(
			'avpvh_at_settings',
			array(
				'summary_api_url' => self::API_URL,
				'summary_model'   => 'model-x',
			)
		);
		$this->responses[ 'POST ' . self::API_URL ] = array( 'choices' => array( array( 'message' => array( 'content' => 'Kort' ) ) ) );

		$result = $this->assertRestOk( $this->rest( 'POST', '/jobs/' . $this->id . '/summary', array( 'part' => '2' ) ) );

		$this->assertSame( "<p>Kort</p>\n", $result['summary'] );
		$this->assertSame( "<p>Kort</p>\n", $result['parts'][1]['summary'] );
		$this->assertSame( '', $result['parts'][0]['summary'] );
		$this->assertSame( '<p>Hele opname</p>', $this->row( $this->id )->summary, 'The whole-recording summary stays.' );
		$this->assertStringEndsWith( "Transcriptie:\n[01:48:10] Nagesprek\n[02:08:20] Einde", $this->requests[0]['body']['messages'][1]['content'] );
	}

	public function test_part_summary_errors(): void {
		$this->split();
		$this->assertRestError( 404, 'avpvh_at_part_missing', $this->rest( 'POST', '/jobs/' . $this->id . '/summary', array( 'part' => '9' ) ) );
		$this->configure();
		$this->assertRestError( 400, 'avpvh_at_part_summary_route', $this->rest( 'POST', '/jobs/' . $this->id . '/summary', array( 'part' => '2' ) ) );
		update_option(
			'avpvh_at_settings',
			array(
				'summary_api_url' => self::API_URL,
				'summary_model'   => 'model-x',
			)
		);
		$this->responses[ 'POST ' . self::API_URL ] = self::http_response( 500, array() );
		$this->assertRestError( 502, 'avpvh_at_summary_service_error', $this->rest( 'POST', '/jobs/' . $this->id . '/summary', array( 'part' => '2' ) ) );
	}

	public function test_shortcode_shows_one_part_with_its_summary(): void {
		global $wpdb;
		$parts               = $this->split();
		$parts[1]['summary'] = '<p>Samenvatting na</p><script>x</script>';
		$wpdb->update( $wpdb->prefix . 'avpvh_at_jobs', array( 'parts' => wp_json_encode( $parts ) ), array( 'id' => $this->id ) );

		$html = do_shortcode( '[avpvh_audio_transcriptie id="' . $this->id . '" part="2" summary="1"]' );
		$this->assertStringContainsString( '<h2>Nagesprek</h2>', $html );
		$this->assertStringContainsString( '2 fragmenten · 00:20:29 · deel 01:48:10 – 02:08:39', $html );
		$this->assertStringContainsString( '<p>Samenvatting na</p>', $html );
		$this->assertStringNotContainsString( '<script', $html );
		$this->assertStringNotContainsString( 'Tot ziens', $html );

		$first = do_shortcode( '[avpvh_audio_transcriptie id="' . $this->id . '" part="1"]' );
		$this->assertStringContainsString( '<h2>Deel 1</h2>', $first, 'An untitled part is numbered.' );
		$this->assertStringContainsString( 'data-to="6490"', $first );
		$this->assertStringNotContainsString( 'Samenvatting', $first, 'Summaries only with summary="1".' );

		$this->assertStringContainsString( 'Dit deel van de transcriptie bestaat niet.', do_shortcode( '[avpvh_audio_transcriptie id="' . $this->id . '" part="7"]' ) );
	}

	public function test_whole_shortcode_has_part_navigation_and_headings(): void {
		global $wpdb;
		$parts               = $this->split();
		$parts[1]['summary'] = '<p>Samenvatting nagesprek</p>';
		$wpdb->update( $wpdb->prefix . 'avpvh_at_jobs', array( 'parts' => wp_json_encode( $parts ) ), array( 'id' => $this->id ) );

		$html = do_shortcode( '[avpvh_audio_transcriptie id="' . $this->id . '" summary="1"]' );
		$this->assertMatchesRegularExpression( '/Nagesprek<\/h3>.*<p>Samenvatting nagesprek<\/p>.*Nagesprek/s', $html );
		$this->assertSame( 1, substr_count( $html, 'Samenvatting nagesprek' ) );

		$anchor = 'avpvh-at-' . $this->id . '-deel-2';
		$this->assertStringContainsString( '<a href="#' . $anchor . '" data-start="6490">Nagesprek</a>', $html );
		$this->assertStringContainsString( '<div class="avpvh-at-public-part" id="' . $anchor . '">', $html );
		$this->assertStringContainsString( '01:48:10 – 02:08:39 · 2 fragmenten', $html );
		$this->assertStringContainsString( '<p>Hele opname</p>', $html );
		$this->assertMatchesRegularExpression( '/Deel 1<\/h3>.*Opening.*Tot ziens.*Nagesprek<\/h3>.*Nagesprek.*Einde/s', $html );

		$this->assertStringNotContainsString( 'avpvh-at-public-parts', do_shortcode( '[avpvh_audio_transcriptie id="' . $this->id . '" from="60"]' ), 'A time range has no part navigation.' );
	}
}
