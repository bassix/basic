<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\Settings;

/** The placeholder help of the legal editor (SR-07): the approved public placeholders with their current public values. */
final readonly class ListLegalPlaceholders
{
    public function __construct(private Placeholders $placeholders, private LegalContent $content)
    {
    }

    /** @return list<array{key: string, value: ?string, masked: bool}>|null null while operator or site data are not set up; a language that is not one of the seven is served in en */
    public function __invoke(string $locale): ?array
    {
        $locale = \in_array($locale, Settings::LOCALES, true) ? $locale : 'en';

        return $this->placeholders->catalog($locale, $this->content->labels($locale));
    }
}
