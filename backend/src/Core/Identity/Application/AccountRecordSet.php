<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Shared\Application\IsolatedTransaction;
use Symfony\Component\DependencyInjection\Attribute\AutowireLocator;
use Symfony\Contracts\Service\ServiceCollectionInterface;

/** Optional account data, collected inside the caller's existing lock and transaction. */
final readonly class AccountRecordSet
{
    /** @param ServiceCollectionInterface<AccountRecords> $providers */
    public function __construct(#[AutowireLocator('app.account_records')] private ServiceCollectionInterface $providers)
    {
    }

    /** @return array<string, mixed> Account data keyed by provider, including build-out providers. */
    public function export(string $user): array
    {
        $records = [];

        foreach ($this->providers as $provider) {
            $records = [...$records, ...$provider->export($user)];
        }

        return $records;
    }

    public function erase(string $user): void
    {
        foreach ($this->providers as $provider) {
            $provider->erase($user);
        }
    }

    /**
     * For the replay after a restore (#2811): each provider stands alone, from its creation on. A failing one neither stops the
     * others nor takes back what they erased, however it fails.
     *
     * @return array<string, \Throwable> the failures by the name of the provider
     */
    public function eraseEach(string $user, IsolatedTransaction $transaction): array
    {
        $failures = [];

        foreach (array_keys($this->providers->getProvidedServices()) as $name) {
            // Created inside: on a new host a variable of a project can be missing, and that is the day of a restore.
            $failure = $transaction->attempt(function () use ($name, $user): void {
                $this->providers->get($name)->erase($user);
            });

            if ($failure instanceof \Throwable) {
                $failures[$name] = $failure;
            }
        }

        return $failures;
    }
}
