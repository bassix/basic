<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Comment\Application\SubmitComment;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Content\Application\CommentPost;
use App\Core\Content\Application\CommentPosts;
use App\Core\Identity\Application\AccountComments;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/**
 * Only proven account ownership is exported; a moderation state is reduced to a publication boolean.
 *
 * @phpstan-import-type OwnComment from AccountComments
 */
final readonly class CommentAccountData implements AccountComments
{
    private const int BATCH_SIZE = 100;
    private const array FORMER_CUSTOMER = [
        'en' => 'Former customer',
        'de' => 'Ehemaliger Kunde',
        'pl' => 'Były klient',
        'fr' => 'Ancien client',
        'es' => 'Antiguo cliente',
        'nl' => 'Voormalige klant',
        'it' => 'Ex cliente',
    ];

    public function __construct(
        private Connection $db,
        private SubmitComment $submit,
        private CommentPosts $posts,
        private ModuleGate $modules,
        private CommentNotices $notices,
    ) {
    }

    public function submit(Submission $submission, string $accountId, ?string $name): void
    {
        $customer = new Submission(
            $submission->form,
            $submission->client,
            '',
            $submission->honeypot,
            $submission->token,
            $submission->fields,
            locale: $submission->locale,
            challenge: $submission->challenge,
        );
        $accountName = null !== $name && '' !== trim($name) ? $name : null;
        ($this->submit)($customer, $accountId, $accountName);
    }

    public function export(string $accountId, ?\DateTimeImmutable $since = null): iterable
    {
        $after = '';

        do {
            $sql = 'SELECT c.id,c.post_id,c.post_title,c.locale,c.author_name,c.message,c.created_at,c.status,p.status AS parent_status'
                . ' FROM post_comment c LEFT JOIN post_comment p ON p.id = c.parent_id'
                . ' WHERE c.account_id = ? AND c.id > ?' . ($since instanceof \DateTimeImmutable ? ' AND c.created_at > ?' : '') . ' ORDER BY c.id';
            $sql = $this->db->getDatabasePlatform()->modifyLimitQuery($sql, self::BATCH_SIZE);
            $rows = $this->db->fetchAllAssociative($sql, [$accountId, $after, ...($since instanceof \DateTimeImmutable ? [$since] : [])], [Types::STRING, Types::STRING, Types::DATETIME_IMMUTABLE]);

            foreach ($rows as $row) {
                $after = (string) $row['id'];
                $post = $this->posts->find((string) $row['post_id'], (string) $row['locale']);
                $parentVisible = null === $row['parent_status'] || 'approved' === $row['parent_status'];
                $published = $this->modules->isActive(ModuleRegistry::COMMENTS)
                    && 'approved' === $row['status'] && $parentVisible && $post instanceof CommentPost;
                $created = new \DateTimeImmutable((string) $row['created_at'], new \DateTimeZone('UTC'));

                yield [
                    'post'      => (string) $row['post_title'],
                    'language'  => (string) $row['locale'],
                    'name'      => (string) $row['author_name'],
                    'text'      => (string) $row['message'],
                    'created'   => $created->format(DATE_ATOM),
                    'published' => $published,
                ];
            }
        } while (self::BATCH_SIZE === count($rows));
    }

    public function forget(string $accountId): void
    {
        $comments = $this->db->fetchFirstColumn('SELECT id FROM post_comment WHERE account_id = ?', [$accountId], [Types::STRING]);
        $this->notices->forget(array_map(strval(...), $comments));
        $this->anonymise($accountId);
    }

    /**
     * For the import of a record file: the comments of a customer name another id from now on.
     *
     * @param \Closure(string): ?string $person who the account is today; null when it stays as it is
     */
    public function handOver(\Closure $person): void
    {
        $customer = ['author_kind' => AuthorKind::Customer->value];

        foreach ($this->db->fetchFirstColumn('SELECT DISTINCT account_id FROM post_comment WHERE account_id IS NOT NULL AND author_kind = :author_kind', $customer) as $account) {
            $today = $person((string) $account);

            if (null !== $today && $today !== $account) {
                $this->db->update('post_comment', ['account_id' => $today], ['account_id' => $account] + $customer);
            }
        }
    }

    /** The comments alone, for the import of a record file: it writes outside a managed transaction, and the replay after it empties the notices. */
    public function anonymise(string $accountId): void
    {
        foreach (self::FORMER_CUSTOMER as $locale => $name) {
            $this->db->update('post_comment', ['account_id' => null, 'author_name' => $name], [
                'account_id' => $accountId,
                'locale'     => $locale,
            ], ['account_id' => Types::STRING, 'author_name' => Types::STRING, 'locale' => Types::STRING]);
        }
    }
}
