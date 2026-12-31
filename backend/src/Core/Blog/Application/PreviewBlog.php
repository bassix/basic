<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

final readonly class PreviewBlog
{
    public function __construct(private BlogPreviewBody $body)
    {
    }

    /** @param array<array-key, mixed> $input */
    public function __invoke(array $input): string
    {
        if ([] !== array_diff(array_keys($input), ['locale', 'bodyMarkdown']) || !\is_string($input['locale'] ?? null) || !\in_array($input['locale'], BlogContent::LOCALES, true) || !\is_string($input['bodyMarkdown'] ?? null) || \strlen($input['bodyMarkdown']) > 262144 || !mb_check_encoding($input['bodyMarkdown'], 'UTF-8')) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $this->body->toSafeHtml($input['bodyMarkdown'], $input['locale']);
    }
}
