<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use App\Core\Identity\Presentation\Api\Resource\StaffAccountList;
use Symfony\Component\Serializer\Normalizer\NormalizerAwareInterface;
use Symfony\Component\Serializer\Normalizer\NormalizerAwareTrait;
use Symfony\Component\Serializer\Normalizer\NormalizerInterface;

/** Optional paging does not add absent metadata to the established picker response. */
final class StaffAccountListNormalizer implements NormalizerInterface, NormalizerAwareInterface
{
    use NormalizerAwareTrait;

    /** @param array<string,mixed> $context */
    public function normalize(mixed $data, ?string $format = null, array $context = []): array
    {
        if (!$data instanceof StaffAccountList) {
            throw new \InvalidArgumentException('Not a staff directory.');
        }
        $result = ['items' => $this->normalizer->normalize($data->items, $format, $context)];

        return null === $data->total ? $result : $result + ['total' => $data->total, 'page' => $data->page, 'pages' => $data->pages, 'size' => $data->size, 'counts' => $data->counts];
    }

    /** @param array<string,mixed> $context */
    public function supportsNormalization(mixed $data, ?string $format = null, array $context = []): bool
    {
        return $data instanceof StaffAccountList;
    }

    public function getSupportedTypes(?string $format): array
    {
        return [StaffAccountList::class => true];
    }
}
