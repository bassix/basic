<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Psr\Log\LogLevel;
use Symfony\Component\HttpKernel\Attribute\WithLogLevel;

/**
 * The message is a fixed code; only explicitly approved details enter problem JSON.
 *
 * @phpstan-type MediaUsage array{type: string, id: string, label: string, href: ?string}
 * @phpstan-type TaxonomySlugChange array{id: string, locale: string, slug: string, newSlug: string}
 * @phpstan-type FolderItem array{id: string, parentId: ?string, name: string, version: int, createdAt: string}
 */
#[WithLogLevel(LogLevel::DEBUG)]
final class Rejected extends \RuntimeException
{
    /**
     * @param list<array<string, string>> $violations
     * @param array{
     *     dependants?: list<string>,
     *     accountId?: string,
     *     customerId?: string,
     *     currentVersion?: int|null,
     *     conflicts?: list<array{scope: string, currentVersion: int, contentId?: string, name?: string}>,
     *     path?: string,
     *     pageId?: string|null,
     *     pageTitle?: string,
     *     blocked?: list<array{code: string}>,
     *     sharedContents?: list<array<string, mixed>>,
     *     paths?: list<array{locale: string, from: string, to: ?string}>,
     *     liveRevision?: int|null,
     *     items?: list<MediaUsage>,
     *     revision?: string,
     *     childFolders?: list<FolderItem>,
     *     assetCount?: int,
     *     folderCount?: int,
     *     usedCount?: int,
     *     trashedCount?: int,
     *     collisionRenames?: list<array{id: string, name: string, newName: string}>,
     *     contentRevision?: string,
     *     assets?: list<array{id: string, items: list<MediaUsage>, revision: string}>,
     *     usageRevision?: string,
     *     postCount?: int,
     *     childCount?: int,
     *     categoryCount?: int,
     *     trashCount?: int,
     *     slugChanges?: list<TaxonomySlugChange>,
     *     locale?: string,
     *     references?: list<array<string, mixed>>,
     * } $members explicitly approved conflict details
     */
    public function __construct(public readonly Rejection $reason, public readonly int $retryAfter = 0, ?\Throwable $previous = null, public readonly array $violations = [], public readonly array $members = [], public readonly ?string $requiredModule = null)
    {
        parent::__construct($reason->value, 0, $previous);
    }
}
