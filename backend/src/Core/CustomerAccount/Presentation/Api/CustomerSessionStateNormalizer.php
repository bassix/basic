<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerSessionState;
use Symfony\Component\Serializer\Normalizer\NormalizerInterface;

/** The two answers of `GET /api/customer/session`: a visitor gets no `displayName`, a signed-in customer without a name gets `null`. */
final readonly class CustomerSessionStateNormalizer implements NormalizerInterface
{
    /** @param array<string, mixed> $context */
    public function normalize(mixed $data, ?string $format = null, array $context = []): array
    {
        if (!$data instanceof CustomerSessionState) {
            throw new \InvalidArgumentException('Not a customer session state.');
        }

        return $data->body();
    }

    /** @param array<string, mixed> $context */
    public function supportsNormalization(mixed $data, ?string $format = null, array $context = []): bool
    {
        return $data instanceof CustomerSessionState;
    }

    public function getSupportedTypes(?string $format): array
    {
        return [CustomerSessionState::class => true];
    }
}
