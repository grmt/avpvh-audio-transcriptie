<?php
/**
 * Missing jobs, failing database writes and concurrent changes.
 *
 * @package AVPVH_Audio_Transcriptie
 */

namespace AVPVH_AT\Tests;

use AVPVH_AT_Plugin;
use WP_REST_Request;

final class FailuresTest extends RestTestCase {

	/**
	 * Runs $before when the next UPDATE of the jobs table is sent, then sends
	 * it unchanged, or sends nothing (a failed query) when $fail is set.
	 */
	private function on_job_update( callable $before, bool $fail = false ): void {
		$filter = static function ( string $query ) use ( &$filter, $before, $fail ): string {
			global $wpdb;
			if ( ! str_starts_with( ltrim( $query ), 'UPDATE' ) || ! str_contains( $query, $wpdb->prefix . 'avpvh_at_jobs' ) ) {
				return $query;
			}
			remove_filter( 'query', $filter );
			$before();
			return $fail ? '' : $query;
		};
		add_filter( 'query', $filter );
	}

	private function delete_job( int $id ): void {
		global $wpdb;
		$wpdb->delete( $wpdb->prefix . 'avpvh_at_jobs', array( 'id' => $id ) );
	}

	private function bump_revision( int $id ): void {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->prefix}avpvh_at_jobs SET revision = revision + 1 WHERE id = %d", $id ) );
	}

	/** @return array<string, array{string, array<string, mixed>}> */
	public static function callbacks(): array {
		return array(
			'get job'        => array( 'get_job', array() ),
			'update title'   => array( 'update_title', array( 'title' => 'X' ) ),
			'upload done'    => array( 'upload_complete', array() ),
			'save segments'  => array( 'save_segments', array() ),
			'save parts'     => array( 'save_parts', array( 'parts' => array() ) ),
			'summary'        => array( 'create_summary', array() ),
			'publish'        => array( 'publish_page', array() ),
			'restore'        => array( 'restore_revision', array( 'revision' => 1 ) ),
		);
	}

	/**
	 * The REST permission checks refuse missing jobs first; the callbacks
	 * still answer 404 for a job deleted after that check.
	 *
	 * @dataProvider callbacks
	 * @param array<string, mixed> $params
	 */
	public function test_callbacks_report_a_missing_job( string $callback, array $params ): void {
		$request = new WP_REST_Request( 'POST', '/avpvh-audio-transcriptie/v1/jobs/999999' );
		$request->set_url_params( array( 'id' => 999999 ) + $params );
		foreach ( $params as $name => $value ) {
			$request->set_param( $name, $value );
		}

		$error = AVPVH_AT_Plugin::$callback( $request );

		$this->assertWPError( $error );
		$this->assertSame( 'avpvh_at_job_missing', $error->get_error_code() );
		$this->assertSame( 404, $error->get_error_data()['status'] );
	}

	public function test_a_job_that_cannot_be_stored(): void {
		$this->configure();
		$this->responses[ 'POST ' . self::SERVICE_URL . '/v1/jobs' ] = array(
			'job_id'     => 'svc-lost',
			'upload_url' => 'https://storage.example.org/upload',
		);
		add_filter( 'query', static fn ( string $query ): string => str_starts_with( ltrim( $query ), 'INSERT INTO' ) && str_contains( $query, 'avpvh_at_jobs' ) ? '' : $query );

		$response = $this->rest(
			'POST',
			'/jobs',
			array(
				'filename'     => 'a.m4a',
				'size'         => 1,
				'content_type' => 'audio/mp4',
			)
		);

		$this->assertRestError( 500, 'avpvh_at_job_not_stored', $response );
	}

	/** @return array<string, mixed> */
	private function save_params(): array {
		return array(
			'revision'  => 0,
			'segments'  => array( self::segment( 'a', 0, 'Nieuw' ) ),
			'dirty_ids' => array( 'a' ),
		);
	}

	public function test_saving_segments_when_the_update_fails_or_loses_a_race(): void {
		$id = $this->job( array( 'segments' => array( self::segment( 'a', 0, 'Oud' ) ) ) );

		$this->on_job_update( static fn () => null, true );
		$this->assertRestError( 500, 'avpvh_at_save_failed', $this->rest( 'PUT', '/jobs/' . $id . '/segments', $this->save_params() ) );

		$this->on_job_update( fn () => $this->bump_revision( $id ) );
		$response = $this->rest( 'PUT', '/jobs/' . $id . '/segments', $this->save_params() );
		$this->assertRestError( 409, 'avpvh_at_revision_conflict', $response );
		$this->assertSame( 1, $response->get_data()['data']['current']['revision'] );

		$this->on_job_update( fn () => $this->delete_job( $id ) );
		$this->assertRestError( 404, 'avpvh_at_job_missing', $this->rest( 'PUT', '/jobs/' . $id . '/segments', array( 'revision' => 1 ) + $this->save_params() ) );
	}

	public function test_restoring_when_the_update_fails_or_loses_a_race(): void {
		global $wpdb;
		$id = $this->job( array( 'segments' => array( self::segment( 'a', 0, 'Nu' ) ) ) );
		$wpdb->insert(
			$wpdb->prefix . 'avpvh_at_revisions',
			array(
				'job_id'     => $id,
				'revision'   => 7,
				'user_id'    => self::$users['administrator'],
				'segments'   => wp_json_encode( array( self::segment( 'a', 0, 'Toen' ) ) ),
				'created_at' => current_time( 'mysql', true ),
			)
		);
		$restore = fn () => $this->rest( 'POST', '/jobs/' . $id . '/restore/7' );

		$this->on_job_update( static fn () => null, true );
		$this->assertRestError( 500, 'avpvh_at_save_failed', $restore() );

		$this->on_job_update( fn () => $this->bump_revision( $id ) );
		$this->assertRestError( 409, 'avpvh_at_revision_conflict', $restore() );

		$this->on_job_update( fn () => $this->delete_job( $id ) );
		$this->assertRestError( 404, 'avpvh_at_job_missing', $restore() );
	}

	/** A running job whose service answer adds a segment. */
	private function running_job(): int {
		$this->configure();
		$id = $this->job(
			array(
				'service_job_id' => 'svc-run',
				'status'         => 'transcribing',
				'segments'       => array( self::segment( 'a', 0, 'A' ) ),
			)
		);
		$this->responses[ 'GET ' . self::SERVICE_URL . '/v1/jobs/svc-run' ] = array(
			'status'   => 'transcribing',
			'progress' => 50,
			'segments' => array( self::segment( 'a', 0, 'A' ), self::segment( 'b', 1, 'B' ) ),
		);
		return $id;
	}

	public function test_refresh_of_a_job_deleted_during_the_service_call(): void {
		$id   = $this->running_job();
		$next = $this->responses[ 'GET ' . self::SERVICE_URL . '/v1/jobs/svc-run' ];
		$this->responses[ 'GET ' . self::SERVICE_URL . '/v1/jobs/svc-run' ] = function () use ( $id, $next ): array {
			$this->delete_job( $id );
			return $next;
		};

		$error = self::call( 'refresh_job', $this->row( $id ) );

		$this->assertWPError( $error );
		$this->assertSame( 'avpvh_at_job_missing', $error->get_error_code() );
	}

	public function test_refresh_when_the_update_fails(): void {
		$id = $this->running_job();
		$this->on_job_update( static fn () => null, true );

		$this->assertRestError( 500, 'avpvh_at_refresh_failed', $this->rest( 'GET', '/jobs/' . $id ) );
	}

	public function test_refresh_of_a_job_deleted_during_the_update(): void {
		$id  = $this->running_job();
		$row = $this->row( $id );
		$this->on_job_update( fn () => $this->delete_job( $id ) );

		$error = self::call( 'refresh_job', $row );

		$this->assertWPError( $error );
		$this->assertSame( 'avpvh_at_job_missing', $error->get_error_code() );
	}

	public function test_refresh_gives_up_merging_after_three_lost_races(): void {
		$id    = $this->running_job();
		$races = 0;
		add_filter(
			'query',
			function ( string $query ) use ( $id, &$races ): string {
				global $wpdb;
				$merge = str_starts_with( ltrim( $query ), 'UPDATE' ) && str_contains( $query, $wpdb->prefix . 'avpvh_at_jobs' ) && ! str_contains( $query, 'revision = revision + 1' );
				if ( $merge && $races < 3 ) {
					++$races;
					$this->bump_revision( $id );
				}
				return $query;
			}
		);

		$job = $this->assertRestOk( $this->rest( 'GET', '/jobs/' . $id ) );

		$this->assertSame( array( 'A' ), array_column( $job['segments'], 'text' ), 'Every merge lost to a newer save.' );
		$this->assertSame( 3, $races );
		$this->assertSame( 3, $job['revision'] );
	}

	public function test_a_part_summary_for_a_job_deleted_meanwhile(): void {
		$id = $this->job(
			array(
				'segments' => array( self::segment( 'a', 0, 'A' ) ),
				'parts'    => array(
					array(
						'id'    => '1',
						'start' => 0,
						'title' => '',
					),
					array(
						'id'    => '2',
						'start' => 10,
						'title' => '',
					),
				),
			)
		);
		update_option(
			'avpvh_at_settings',
			array(
				'summary_api_url' => 'https://example.org/v1/chat/completions',
				'summary_model'   => 'm',
			)
		);
		$this->responses['POST https://example.org/v1/chat/completions'] = function () use ( $id ): array {
			$this->delete_job( $id );
			return array( 'choices' => array( array( 'message' => array( 'content' => 'Kort' ) ) ) );
		};

		$this->assertRestError( 404, 'avpvh_at_job_missing', $this->rest( 'POST', '/jobs/' . $id . '/summary', array( 'part' => '1' ) ) );
	}

	public function test_publishing_when_wordpress_refuses_the_page(): void {
		$id = $this->job();
		add_filter( 'wp_insert_post_empty_content', '__return_true' );

		$response = $this->rest( 'POST', '/jobs/' . $id . '/publish' );

		$this->assertSame( 'empty_content', $response->get_data()['code'] );
	}

	public function test_publishing_when_the_stored_menu_item_is_not_a_menu_item(): void {
		$id    = $this->job();
		$menu  = wp_create_nav_menu( 'Hoofdmenu' );
		$first = $this->assertRestOk( $this->rest( 'POST', '/jobs/' . $id . '/publish', array( 'status' => 'publish' ) ) );
		update_post_meta( $first['page_id'], '_avpvh_at_menu_item_id', self::factory()->post->create() );

		$response = $this->rest(
			'POST',
			'/jobs/' . $id . '/publish',
			array(
				'status'   => 'publish',
				'menu_ref' => 'classic:' . $menu,
			)
		);

		$this->assertSame( 'update_nav_menu_item_failed', $response->get_data()['code'] );
	}

	private function navigation( string $content = '' ): int {
		return self::factory()->post->create(
			array(
				'post_type'    => 'wp_navigation',
				'post_status'  => 'publish',
				'post_content' => $content,
			)
		);
	}

	/** Makes WordPress refuse to save the given navigation post. */
	private static function refuse_navigation( int $navigation_id ): void {
		add_filter(
			'wp_insert_post_empty_content',
			static fn ( bool $empty, array $post ): bool => $empty || (int) ( $post['ID'] ?? 0 ) === $navigation_id,
			10,
			2
		);
	}

	/** @param array<string, mixed> $params */
	private function publish( int $id, array $params ): \WP_REST_Response {
		return $this->rest( 'POST', '/jobs/' . $id . '/publish', array( 'status' => 'publish' ) + $params );
	}

	public function test_publishing_when_the_navigation_cannot_be_saved(): void {
		$id         = $this->job();
		$navigation = $this->navigation();
		self::refuse_navigation( $navigation );

		$this->assertSame( 'empty_content', $this->publish( $id, array( 'menu_ref' => 'block:' . $navigation ) )->get_data()['code'] );
	}

	public function test_moving_when_the_old_navigation_cannot_be_saved(): void {
		$id    = $this->job();
		$old   = $this->navigation();
		$new   = $this->navigation();
		$menu  = wp_create_nav_menu( 'Hoofdmenu' );
		$this->assertRestOk( $this->publish( $id, array( 'menu_ref' => 'block:' . $old ) ) );
		self::refuse_navigation( $old );

		$this->assertSame( 'empty_content', $this->publish( $id, array( 'menu_ref' => 'block:' . $new ) )->get_data()['code'], 'Block navigation to block navigation.' );
		$this->assertSame( 'empty_content', $this->publish( $id, array( 'menu_ref' => 'classic:' . $menu ) )->get_data()['code'], 'Block navigation to classic menu.' );
	}

	public function test_moving_away_from_a_deleted_or_already_cleaned_navigation(): void {
		$id    = $this->job();
		$old   = $this->navigation();
		$other = $this->navigation();
		$menu  = wp_create_nav_menu( 'Hoofdmenu' );
		$this->assertRestOk( $this->publish( $id, array( 'menu_ref' => 'block:' . $old ) ) );
		wp_update_post(
			array(
				'ID'           => $old,
				'post_content' => '',
			)
		);
		$this->assertRestOk( $this->publish( $id, array( 'menu_ref' => 'block:' . $other ) ) );

		wp_delete_post( $other, true );
		$page = $this->assertRestOk( $this->publish( $id, array( 'menu_ref' => 'classic:' . $menu ) ) );
		$this->assertGreaterThan( 0, $page['menu_item_id'] );
	}

	public function test_publishing_options_without_a_job(): void {
		$options = $this->assertRestOk( $this->rest( 'GET', '/publishing-options' ) );
		$this->assertNull( $options['existing_page'] );
	}

	public function test_a_navigation_path_through_a_block_without_inner_blocks(): void {
		$blocks = array( array( 'blockName' => 'core/navigation-link' ) );

		$this->assertFalse( self::call_with( 'place_navigation_link', array( &$blocks, '0.0', array( 'attrs' => array() ), 7 ) ) );
	}
}
