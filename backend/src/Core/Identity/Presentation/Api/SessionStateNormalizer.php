<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use App\Core\Identity\Presentation\Api\Resource\SessionState;
use Symfony\Component\Serializer\Normalizer\NormalizerInterface;

/**
 * The two answers of `GET /api/session` (R-32-15): `skip_null_values` is one switch per operation, but a visitor gets no
 * `displayName` at all while a signed-in person without one gets `null`.
 */
final readonly class SessionStateNormalizer implements NormalizerInterface
{
    /** @param array<string, mixed> $context */
    public function normalize(mixed $data, ?string $format = null, array $context = []): array
    {
        if (!$data instanceof SessionState) {
            throw new \InvalidArgumentException('Not a session state.');
        }

        return $data->authenticated ? ['authenticated' => true, 'displayName' => $data->displayName] : ['authenticated' => false];
    }

    /** @param array<string, mixed> $context */
    public function supportsNormalization(mixed $data, ?string $format = null, array $context = []): bool
    {
        return $data instanceof SessionState;
    }

    public function getSupportedTypes(?string $format): array
    {
        return [SessionState::class => true];
    }
}
