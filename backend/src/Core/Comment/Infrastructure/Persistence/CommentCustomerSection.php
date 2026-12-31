<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Customers\Application\Person\CustomerRecords;
use App\Core\Customers\Application\Person\PersonFacts;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\Viewer;

/**
 * The comments a person wrote while signed in (plan 31, 4.1): `post_comment.account_id` holds the person id, never the
 * customer's, so a colleague's comments stay as they are. Staff and the person export the same: whether a comment is published, not why it is not, because the reason belongs to
 * `comments.read`. A permanent deletion takes id and name away and leaves the text, as for the accounts of today.
 */
final readonly class CommentCustomerSection implements CustomerRecords, PersonFacts
{
    public function __construct(private CommentAccountData $comments)
    {
    }

    public function export(PersonId $person, Viewer $viewer, ?\DateTimeImmutable $since): array
    {
        return ['comments' => $this->comments->export($person->value, $since)];
    }

    /** The person's own words, without the title of the post: staff typed that. */
    public function facts(PersonId $person, ?\DateTimeImmutable $since): array
    {
        return ['comments' => $this->own($person, $since)];
    }

    /** The title of a post says nothing about the person. */
    public function typedByOthers(PersonId $person, ?\DateTimeImmutable $since): array
    {
        return [];
    }

    public function erase(PersonId $person): void
    {
        $this->comments->forget($person->value);
    }

    /** @return iterable<array<string, bool|string>> */
    private function own(PersonId $person, ?\DateTimeImmutable $since): iterable
    {
        foreach ($this->comments->export($person->value, $since) as $comment) {
            yield array_diff_key($comment, ['post' => true]);
        }
    }
}
