<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerMe;
use Symfony\Component\Serializer\Normalizer\NormalizerInterface;

/** `GET` and `PATCH /api/customer/me` name every member, also a name the person does not have or may not see. */
final readonly class CustomerMeNormalizer implements NormalizerInterface
{
    /** @param array<string, mixed> $context */
    public function normalize(mixed $data, ?string $format = null, array $context = []): array
    {
        if (!$data instanceof CustomerMe) {
            throw new \InvalidArgumentException('Not the details of a customer.');
        }

        return $data->body();
    }

    /** @param array<string, mixed> $context */
    public function supportsNormalization(mixed $data, ?string $format = null, array $context = []): bool
    {
        return $data instanceof CustomerMe;
    }

    public function getSupportedTypes(?string $format): array
    {
        return [CustomerMe::class => true];
    }
}
