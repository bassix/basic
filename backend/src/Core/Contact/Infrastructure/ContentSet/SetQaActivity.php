<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\ContentSet;

use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Module\ModuleRegistry;

/** @phpstan-import-type Entry from ContentSetSection */
final readonly class SetQaActivity implements SetData
{
    /**
     * @param list<Entry>                                                 $rows
     * @param \Closure(string, int): array<string, array<string, string>> $metadata
     */
    public function __construct(private array $rows, private \Closure $metadata)
    {
    }

    /** @return list<ContactRequest> */
    public function records(string $owner): array
    {
        $contacts = [];

        foreach ($this->rows as $index => $row) {
            $copy = ($this->metadata)(ModuleRegistry::CONTACT, $index + 1);
            $text = $copy[$row['data']['locale']];
            $record = new ContactRequest($row['id'], $text['title'], $row['data']['address'], $text['title'], $text['body'], $row['data']['locale'], ContactRequestStatus::New, hash('sha256', $row['key']), ContactRequest::contentHash($text['title'], $row['data']['address'], $text['title'], $text['body']), ['qaOwner' => $owner, 'translations' => $copy], $row['at']);
            'spam' === $row['data']['status'] ? $record->markSpam() : $record->changeStatus(ContactRequestStatus::from($row['data']['status']));
            $contacts[] = $record;
        }

        return $contacts;
    }
}
