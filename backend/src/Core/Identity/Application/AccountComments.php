<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Shared\Application\AntiSpam\Submission;

/**
 * Identity owns the account boundary; Comment owns admission, publication and retained text.
 *
 * @phpstan-type OwnComment array{
 *     post: string,
 *     language: string,
 *     name: string,
 *     text: string,
 *     created: string,
 *     published: bool,
 * }
 */
interface AccountComments
{
    public function submit(Submission $submission, string $accountId, ?string $name): void;

    /** @return iterable<OwnComment> */
    public function export(string $accountId): iterable;

    /** Called only by permanent deletion, under the account lock and writing transaction. */
    public function forget(string $accountId): void;
}
