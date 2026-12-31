<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ErasedPersons;
use App\Core\Shared\Application\Records\ForgetsPersons;
use App\Core\Shared\Application\Records\IdKind;
use App\Core\Shared\Application\Records\JoinsRecords;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;

/** Comments follow their post by its address. Without a post in the new site they stay in the admin area under the stored title. */
final readonly class CarriedComments implements CarriedRecords, JoinsRecords, ForgetsPersons
{
    public function __construct(private CommentAccountData $accounts)
    {
    }

    public function tables(): array
    {
        return [new RecordTable('Comments', 'post_comment', 'id post_id post_title:nfc locale parent_id author_kind account_id author_name:nfc author_email message content_hash status prior_status created_at:time status_at:time status_by edited_at:time', adapt: $this->adapt(...))];
    }

    /** What a customer of v3 wrote names the old account. It goes to the person, also when the account stays as staff. */
    public function joinRecords(RecordReferences $references): void
    {
        $this->accounts->handOver($references->personOf(...));
    }

    /** The comment stays without its author, as after any erasure. */
    public function forgetPersons(ErasedPersons $persons): void
    {
        foreach ($persons->ids as $id) {
            $this->accounts->anonymise($id);
        }
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function adapt(array $row, RecordReferences $references): array
    {
        $post = $references->get(RecordReferences::PAGE, (string) $row['post_id'], (string) $row['locale']);

        if (null === $post) {
            $references->note('Comments whose post is not in the content set (kept in the admin area)');
        } else {
            $row['post_id'] = $post;
        }

        if ('customer' === $row['author_kind'] && null !== $row['account_id']) {
            // The author was a customer when they wrote. Today the id can be the one of a person, of staff or of nobody.
            $references->owners->enter(IdKind::OldAccount, (string) $row['account_id']);
        }

        return $row;
    }
}
