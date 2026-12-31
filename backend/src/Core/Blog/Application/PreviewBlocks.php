<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\RateLimiter\RateLimiterFactory;

/**
 * The admin preview of the unsaved blocks of a page (R-32-53): the same validation as a save and the same public
 * projection as the site, in one language, so the editor sees what visitors get. Nothing is stored. Every call spends
 * the budget of the account first (R-32-64, `blocks_preview` in `config/packages/rate_limiter.yaml`), before the input is
 * read, so a refused call costs neither validation nor media lookups; a limiter that cannot answer fails closed.
 */
final readonly class PreviewBlocks
{
    /** No content has this id, so a block id that belongs to a saved page is never a conflict here. */
    private const string NO_CONTENT = '00000000-0000-0000-0000-000000000000';

    public function __construct(
        private BlockValidator $validator,
        private PublicBlocks $public,
        #[Autowire(service: 'limiter.blocks_preview')]
        private RateLimiterFactory $budget,
    ) {
    }

    /** @param array<array-key, mixed> $input
     * @param string $account the identifier of the signed-in account, hashed for the limiter key
     *
     * @return list<array{id: string, type: string, variant?: string, fields: array<string, mixed>}> */
    public function __invoke(array $input, string $account): array
    {
        try {
            $limit = $this->budget->create(hash('sha256', $account))->consume();
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
        }

        if ([] !== array_diff(array_keys($input), ['locale', 'blocks']) || !\is_string($input['locale'] ?? null) || !\in_array($input['locale'], BlogContent::LOCALES, true) || !\is_array($input['blocks'] ?? null) || !array_is_list($input['blocks'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if ([] === $input['blocks']) {
            return [];
        }
        // the saved id of a block belongs to its page, a preview gets fresh ones
        $rows = array_map(static function (mixed $row): mixed {
            if (\is_array($row)) {
                unset($row['id']);
            }

            return $row;
        }, $input['blocks']);

        return $this->public->project($this->validator->validate(self::NO_CONTENT, 'page', $rows), $input['locale'], preview: true);
    }
}
