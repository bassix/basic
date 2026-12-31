<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure;

use App\Core\Shared\Application\ProjectPrivacy;
use Symfony\Component\HttpKernel\CacheWarmer\CacheWarmerInterface;

/** The configured sanitizer is available after compilation, before the release serves traffic. */
final readonly class ProjectPrivacyWarmer implements CacheWarmerInterface
{
    public function __construct(private ProjectPrivacy $privacy)
    {
    }

    public function isOptional(): bool
    {
        return false;
    }

    public function warmUp(string $cacheDir, ?string $buildDir = null): array
    {
        $this->privacy->validateTranslations();

        return [];
    }
}
