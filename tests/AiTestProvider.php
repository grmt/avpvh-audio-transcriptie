<?php
/**
 * A text-generation provider for the WordPress AI Client, controlled by the
 * tests: whether it is configured, its reply, and failures.
 *
 * @package AVPVH_Audio_Transcriptie
 */

namespace AVPVH_AT\Tests;

use WordPress\AiClient\AiClient;
use WordPress\AiClient\Messages\DTO\MessagePart;
use WordPress\AiClient\Messages\DTO\ModelMessage;
use WordPress\AiClient\Providers\AbstractProvider;
use WordPress\AiClient\Providers\Contracts\ModelMetadataDirectoryInterface;
use WordPress\AiClient\Providers\Contracts\ProviderAvailabilityInterface;
use WordPress\AiClient\Providers\DTO\ProviderMetadata;
use WordPress\AiClient\Providers\Enums\ProviderTypeEnum;
use WordPress\AiClient\Providers\Models\Contracts\ModelInterface;
use WordPress\AiClient\Providers\Models\DTO\ModelConfig;
use WordPress\AiClient\Providers\Models\DTO\ModelMetadata;
use WordPress\AiClient\Providers\Models\DTO\SupportedOption;
use WordPress\AiClient\Providers\Models\Enums\CapabilityEnum;
use WordPress\AiClient\Providers\Models\Enums\OptionEnum;
use WordPress\AiClient\Providers\Models\TextGeneration\Contracts\TextGenerationModelInterface;
use WordPress\AiClient\Results\DTO\Candidate;
use WordPress\AiClient\Results\DTO\GenerativeAiResult;
use WordPress\AiClient\Results\DTO\TokenUsage;
use WordPress\AiClient\Results\Enums\FinishReasonEnum;

final class AiTestProvider extends AbstractProvider {

	/** Whether the provider reports itself as configured. */
	public static bool $configured = false;

	/** Thrown by the availability check, if set. */
	public static ?\Throwable $availability_failure = null;

	/** Text the model answers with. */
	public static string $reply = 'Samenvatting';

	/** Thrown by the model, if set. */
	public static ?\Throwable $failure = null;

	/** @var array<int, array{system: string|null, prompt: string}> What the model received. */
	public static array $requests = array();

	/** Registers the provider once and resets its state. */
	public static function reset( bool $configured ): void {
		$registry = AiClient::defaultRegistry();
		if ( ! $registry->hasProvider( 'avpvh-at-test' ) ) {
			$registry->registerProvider( self::class );
		}
		self::$configured           = $configured;
		self::$availability_failure = null;
		self::$reply                = 'Samenvatting';
		self::$failure              = null;
		self::$requests             = array();
	}

	protected static function createProviderMetadata(): ProviderMetadata {
		return new ProviderMetadata( 'avpvh-at-test', 'AVPVH test', ProviderTypeEnum::cloud() );
	}

	protected static function createProviderAvailability(): ProviderAvailabilityInterface {
		return new class() implements ProviderAvailabilityInterface {
			public function isConfigured(): bool {
				if ( null !== AiTestProvider::$availability_failure ) {
					throw AiTestProvider::$availability_failure;
				}
				return AiTestProvider::$configured;
			}
		};
	}

	protected static function createModelMetadataDirectory(): ModelMetadataDirectoryInterface {
		return new class() implements ModelMetadataDirectoryInterface {
			public function listModelMetadata(): array {
				return array( AiTestProvider::model_metadata() );
			}

			public function hasModelMetadata( string $model_id ): bool {
				return 'avpvh-at-test-model' === $model_id;
			}

			public function getModelMetadata( string $model_id ): ModelMetadata {
				return AiTestProvider::model_metadata();
			}
		};
	}

	/** A text model that accepts a system instruction. */
	public static function model_metadata(): ModelMetadata {
		return new ModelMetadata(
			'avpvh-at-test-model',
			'AVPVH test model',
			array( CapabilityEnum::textGeneration() ),
			array(
				new SupportedOption( OptionEnum::inputModalities() ),
				new SupportedOption( OptionEnum::outputModalities() ),
				new SupportedOption( OptionEnum::systemInstruction() ),
			)
		);
	}

	protected static function createModel( ModelMetadata $model_metadata, ProviderMetadata $provider_metadata ): ModelInterface {
		return new class( $model_metadata, $provider_metadata ) implements ModelInterface, TextGenerationModelInterface {
			private ModelConfig $config;

			public function __construct( private ModelMetadata $model_metadata, private ProviderMetadata $provider_metadata ) {
				$this->config = new ModelConfig();
			}

			public function metadata(): ModelMetadata {
				return $this->model_metadata;
			}

			public function providerMetadata(): ProviderMetadata {
				return $this->provider_metadata;
			}

			public function setConfig( ModelConfig $config ): void {
				$this->config = $config;
			}

			public function getConfig(): ModelConfig {
				return $this->config;
			}

			public function generateTextResult( array $prompt ): GenerativeAiResult {
				if ( null !== AiTestProvider::$failure ) {
					throw AiTestProvider::$failure;
				}
				$text = '';
				foreach ( $prompt as $message ) {
					foreach ( $message->getParts() as $part ) {
						$text .= (string) $part->getText();
					}
				}
				AiTestProvider::$requests[] = array(
					'system' => $this->config->getSystemInstruction(),
					'prompt' => $text,
				);
				return new GenerativeAiResult(
					'avpvh-at-test-result',
					array( new Candidate( new ModelMessage( array( new MessagePart( AiTestProvider::$reply ) ) ), FinishReasonEnum::stop() ) ),
					new TokenUsage( 1, 1, 2 ),
					$this->provider_metadata,
					$this->model_metadata
				);
			}

			public function streamGenerateTextResult( array $prompt ): \Generator {
				yield $this->generateTextResult( $prompt );
			}
		};
	}
}
