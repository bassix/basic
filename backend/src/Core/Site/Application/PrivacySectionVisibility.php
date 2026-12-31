<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModulePrivacy;
use App\Core\Shared\Application\PrivacyOffer;
use App\Core\Shared\Application\ProjectPrivacy;
use App\Core\Shared\Application\UsagePolicy;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

final readonly class PrivacySectionVisibility
{
    /** @param iterable<PrivacyOffer> $offers */
    public function __construct(
        #[AutowireIterator(PrivacyOffer::class)]
        private iterable $offers,
        private ?ModuleGate $modules = null,
        private ?ModulePrivacy $privacy = null,
        private ?ProjectPrivacy $projects = null,
    ) {
    }

    public function usageVisible(string $module, UsagePolicy $usage): bool
    {
        return (($this->modules?->isActive($module) ?? true) && $usage->enabled()) || true === $this->privacy?->hasStoredData($module);
    }

    /** @return iterable<string> */
    public function projectSections(string $locale): iterable
    {
        if (!$this->modules instanceof ModuleGate || !$this->projects instanceof ProjectPrivacy) {
            return [];
        }

        return $this->projects->sections($locale, $this->modules);
    }

    public function visible(string $module): bool
    {
        $offered = null;

        foreach ($this->offers as $offer) {
            $offered = $offer->offered($module);

            if (null !== $offered) {
                break;
            }
        }
        $offered ??= true === $this->modules?->isActive($module);

        return $offered || true === $this->privacy?->hasStoredData($module);
    }
}
