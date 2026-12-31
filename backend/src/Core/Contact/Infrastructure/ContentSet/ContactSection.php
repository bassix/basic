<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\ContentSet;

use App\Core\Contact\Application\ContactReplyMail;
use App\Core\Contact\Application\ContactStaffDirectory;
use App\Core\Contact\Application\ContactSubmissionValidator;
use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\ORM\EntityManagerInterface;

/** @phpstan-type Record ContactRequest|ContactReply|ContactActivity */
final readonly class ContactSection implements ContentSetSection
{
    public const array QA_WORDS = [
        ModuleRegistry::CONTACT => ['Contact', 'Anfrage', 'Zapytanie', 'Demande', 'Consulta', 'Aanvraag', 'Richiesta'],
    ];

    /** Stable receipt numbers, parents first. */
    private const array TYPES = [ContactRequest::class, ContactReply::class, ContactActivity::class];

    public function __construct(private EntityManagerInterface $entities, private ?ContactStaffDirectory $staff = null)
    {
    }

    public static function summary(): array
    {
        return [];
    }

    public static function read(string $directory, string $name, string $receipt, array $locales): SetData
    {
        return SetActivity::read($directory, $locales);
    }

    public static function inventory(SetContext $ctx, array $locales, \Closure $entry, \Closure $address, \Closure $mail): array
    {
        $rows = [];

        for ($n = 1; $n <= 120; ++$n) {
            $rows[] = $entry(ModuleRegistry::CONTACT, (string) $n, [
                'address' => $address(ModuleRegistry::CONTACT, $n),
                'locale'  => $locales[($n - 1) % 7],
                'status'  => ['new', 'read', 'done', 'spam'][($n - 1) % 4],
            ], [], (2 + $n % 19) * 86400);
        }

        return [ModuleRegistry::CONTACT => $rows];
    }

    public static function prepare(SetContext $ctx, array $rows, \Closure $labels, \Closure $metadata, bool $writing): array
    {
        if (SetContext::QA_ACTIVITY !== $ctx->phase) {
            return [];
        }

        return [$ctx->name . ':activity:contacts' => new SetQaActivity($rows[ModuleRegistry::CONTACT], $metadata)];
    }

    public static function accepts(SetData $data, string $phase): bool
    {
        return match ($phase) {
            SetContext::QA_ACTIVITY                                                              => $data instanceof SetQaActivity,
            SetContext::INITIAL, SetContext::ACTIVITY, SetContext::INVENTORY, SetContext::REMOVE => $data instanceof SetActivity,
            default                                                                              => false,
        };
    }

    public function key(): string
    {
        return ModuleRegistry::CONTACT;
    }

    public function order(): int
    {
        return 50;
    }

    public function validate(SetData $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaActivity) {
            $repository = $this->entities->getRepository(ContactRequest::class);

            foreach ($section->records($ctx->name) as $record) {
                if (null !== $repository->find($record->id) || null !== $repository->findOneBy([ContactSubmissionValidator::EMAIL_FIELD => $record->email])) {
                    throw new \DomainException('QA volume refused: activity identity or natural key collision.');
                }
            }

            return;
        }

        if (SetContext::INITIAL !== $ctx->phase) {
            $this->records($section, $ctx);
        }
    }

    public function load(SetData $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaActivity) {
            foreach ($section->records($ctx->name) as $record) {
                $this->entities->persist($record);
            }

            return;
        }

        if (SetContext::INITIAL === $ctx->phase) {
            return;
        }
        $records = $this->records($section, $ctx);

        if ($ctx->replace) {
            $this->remove($section, $ctx);
        }

        foreach ($records as $record) {
            if (null === $this->entities->find($record::class, $record->id)) {
                $this->entities->persist($record);
            }
        }
    }

    public function prune(SetData $section, SetContext $ctx): void
    {
        if (SetContext::REMOVE === $ctx->phase) {
            // Collect the associated delivery identities for the mail writer.
            $this->records($section, $ctx);
            $this->remove($section, $ctx);

            return;
        }
        $this->delete($ctx->obsolete);
    }

    private function remove(SetData $section, SetContext $ctx): void
    {
        if (!$section instanceof SetActivity) {
            throw new \LogicException('Expected demo activity.');
        }
        $ids = [];

        foreach ($section->contacts as $row) {
            $ids[0][] = $ctx->uuid('contact', $row['id']);

            if (isset($row['reply'])) {
                $ids[1][] = $ctx->uuid('contact-reply', $row['id']);
            }
            // Remove a former assignment even if its staff account has disappeared.
            $ids[2][] = $ctx->uuid('contact-assignment', $row['id']);
        }
        $this->delete($ids);
        $this->entities->flush();
    }

    /** @param array<int, list<string>> $ids */
    private function delete(array $ids): void
    {
        foreach (array_reverse(self::TYPES, true) as $kind => $class) {
            foreach ($ids[$kind] ?? [] as $id) {
                $stored = $this->entities->find($class, $id);

                if (null !== $stored) {
                    $this->entities->remove($stored);
                }
            }
        }
    }

    /** @return list<Record> */
    private function records(SetData $section, SetContext $ctx): array
    {
        if (!$section instanceof SetActivity) {
            throw new \LogicException('Expected demo activity.');
        }
        $records = [];
        $at = $ctx->now->modify('-7 days');
        $delivery = $ctx->delivery ?? throw new \LogicException('Missing delivery collector.');
        $receipt = $ctx->receipt ?? throw new \LogicException('Missing receipt collector.');
        $member = [] === $section->contacts ? null : ($this->staff?->eligible()[0] ?? null);

        foreach ($section->contacts as $number => $row) {
            $created = $at->modify('-' . ($number + 1) . ' days');
            $id = $ctx->uuid('contact', $row['id']);
            $email = $row[ContactSubmissionValidator::EMAIL_FIELD];
            $contact = new ContactRequest($id, $row['name'], $email, $row['subject'], $row['message'], $row['locale'], ContactRequestStatus::New, hash('sha256', $id), ContactRequest::contentHash($row['name'], $email, $row['subject'], $row['message']), [], $created);

            if ('spam' === $row['status']) {
                $contact->markSpam();
            } else {
                $contact->changeStatus(ContactRequestStatus::from($row['status']));
                $delivery('contact-operator', $id, 'operator@example.invalid', $row['subject'], 'accepted', $created);

                if ($row['confirmation']) {
                    $delivery('contact-confirmation', $id, $email, $row['subject'], 'accepted', $created);
                }
            }

            if ($row['assign'] && null !== $member) {
                $contact->assign($member->id);
                $assignment = ContactActivity::assignment($ctx->uuid('contact-assignment', $row['id']), $id, $member->id, null, $at);
                $assignment->recordOrder(++$contact->threadOrder);
                $records[] = $assignment;
            }

            if (isset($row['reply'])) {
                $reply = new ContactReply($ctx->uuid('contact-reply', $row['id']), $id, 'Re: ' . $row['subject'], $row['reply']['message'] . "\n\n" . ContactReplyMail::quoted($row['message']), $at, $member?->id, answer: $row['reply']['message'], quoted: true);
                $reply->recordOrder(++$contact->threadOrder);
                $records[] = $reply;
                $delivery('contact-reply', $reply->id, $email, $reply->subject, $row['reply']['status'], $at);
            }
            $records[] = $contact;
        }

        foreach ($records as $record) {
            $kind = array_search($record::class, self::TYPES, true);

            if (false === $kind) {
                throw new \LogicException('Unregistered activity receipt kind.');
            }
            $receipt($kind, $record->id);
        }

        return $records;
    }
}
