<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\LanguageTransitions;
use App\Core\Content\Application\PublicationRules;

final readonly class ContentPublicationRules implements PublicationRules
{
    public function transitions(string $from): array
    {
        return array_values(array_map(static fn (LanguageStatus $to): string => $to->value, array_filter(LanguageStatus::cases(), static fn (LanguageStatus $to): bool => LanguageTransitions::allowed(LanguageStatus::from($from), $to))));
    }
    public function action(string $from, string $to): string
    {
        return match (LanguageTransitions::action(LanguageStatus::from($from), LanguageStatus::from($to))) {
            LanguageTransitions::PUBLISH => 'page.publish',
            LanguageTransitions::MANAGE  => 'page.language.manage',
            default                      => 'page.write',
        };
    }
}
