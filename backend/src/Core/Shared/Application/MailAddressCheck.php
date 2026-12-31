<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Keep only field names, even when a list mixes live and reserved addresses. */
final class MailAddressCheck
{
    /** @var array<string, true> */
    public private(set) array $reserved = [];

    /** @var array<string, true> */
    public private(set) array $test = [];

    /** @var array<string, true> */
    public private(set) array $missing = [];

    /** @param list<string> $addresses */
    public function recipients(string $field, array $addresses): void
    {
        if ([] === array_filter($addresses, MailConfiguration::isAddress(...))) {
            $this->missing[$field] = true;
        }

        $this->inspect($field, $addresses);
    }

    /** @param list<string> $addresses */
    public function inspect(string $field, array $addresses): void
    {
        foreach ($addresses as $address) {
            $domain = '.' . strtolower(substr((string) strrchr(trim($address), '@'), 1));

            if (str_ends_with($domain, '.test')) {
                $this->test[$field] = true;
            }

            foreach (['.example.com', '.example.org', '.example.net', '.invalid'] as $suffix) {
                if (str_ends_with($domain, $suffix)) {
                    $this->reserved[$field] = true;
                }
            }
        }
    }
}
