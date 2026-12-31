<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

/**
 * @phpstan-type AdminCommentItem array{
 *     id: string,
 *     status: string,
 *     name: string,
 *     email: ?string,
 *     kind: string,
 *     accountId: ?string,
 *     message: string,
 *     parentName: ?string,
 *     post: string,
 *     postTitle: string,
 *     address: ?string,
 *     postGone: bool,
 *     locale: string,
 *     createdAt: string,
 *     statusAt: string,
 *     statusBy: ?string,
 * }
 * @phpstan-type AdminCommentPage array{
 *     items: list<AdminCommentItem>,
 *     total: int,
 *     page: int,
 *     pages: int,
 *     counts: array<string, int>,
 * }
 * @phpstan-type AdminCommentThread array{
 *     comment: AdminCommentItem,
 *     thread: list<AdminCommentItem>,
 * }
 */
interface CommentAdministration
{
    /** @param array<string, mixed> $query
     * @return AdminCommentPage
     */
    public function listing(array $query): array;

    /** @return AdminCommentThread */
    public function detail(string $id): array;

    /** @param array<string, mixed> $body
     * @return list<array{id: string, changed: bool, reason: ?string}>
     */
    public function bulk(array $body): array;

    /** @param array<string, mixed> $body */
    public function reply(string $id, array $body): string;
}
