<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Media\Application\MediaKeys;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Presentation\Api\Resource\MediaRef;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<MediaRef> */
final readonly class MediaRefProvider implements ProviderInterface
{
    /** @param list<string> $locales */
    public function __construct(private MediaKeys $keys, private MediaReferences $media, private array $locales, private string $defaultLocale)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MediaRef
    {
        $request = $context['request'] ?? null;
        $asked = $request instanceof Request ? $request->query->getString('locale', $this->defaultLocale) : $this->defaultLocale;
        $locale = \in_array($asked, $this->locales, true) ? $asked : $this->defaultLocale;
        $key = (string) ($uriVariables['key'] ?? '');

        if (!$this->keys->declares($key)) {
            throw new NotFoundHttpException();
        }

        // A declared key without a released medium is an empty answer, not an error: the browser logs a 404 as a failed resource (#1170).
        $image = $this->media->publicImageByKey($key, $locale);

        return new MediaRef($key, $image['variants'] ?? [], $image['alt'] ?? '');
    }
}
