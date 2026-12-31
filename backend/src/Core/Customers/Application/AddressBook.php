<?php

declare(strict_types=1);

namespace App\Core\Customers\Application;

use App\Core\Customers\Domain\Address;
use App\Core\Identity\Application\AccountScope;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

final readonly class AddressBook
{
    private const int LIMIT = 50;

    public function __construct(
        private AccountScope $access,
        private AddressStore $store,
        private Transaction $transaction,
        private AuthorizationCheckerInterface $authorization,
        private PostalInput $input,
        private Clock $clock,
        private int $pageSize,
    ) {
    }

    /** @return array{list<array<string,string|bool>>,int,int,int,int,string,array<string,string|bool>|null} */
    public function page(?string $adminTarget, int $page): array
    {
        return $this->access->within($adminTarget, function (string $user) use ($page, $adminTarget): array {
            $book = $this->store->get($user);
            $total = $this->store->count($user);
            $pages = max(1, (int) ceil($total / $this->pageSize));
            $page = max(1, min($page, $pages));
            $items = $this->store->page($book, ($page - 1) * $this->pageSize, $this->pageSize);
            $successor = null === $adminTarget && 1 === $page && $total > 1 ? $this->store->oldestOther($book)?->view(null) : null;

            return [$items, $total, self::LIMIT, $page, $pages, $book->version, $successor];
        });
    }

    /** @param array<array-key,mixed> $body */
    public function write(string $action, ?string $id, array $body): string
    {
        return $this->access->within(null, function (string $user) use ($action, $id, $body): string {
            $book = $this->store->get($user);
            $current = null === $id ? null : $this->store->find($user, $id);

            if ((null !== $id && !$current instanceof Address) || !$this->authorization->isGranted('OWN_ADDRESS', $current->owner ?? $user)) {
                throw new NotFoundHttpException();
            }

            if (($body['version'] ?? null) !== $book->version) {
                throw new Rejected(Rejection::VersionConflict);
            }
            unset($body['version']);

            if ('create' === $action && $this->store->count($user) >= self::LIMIT) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'addresses', 'code' => 'too_many']]);
            }

            if (in_array($action, ['create', 'edit'], true)) {
                $address = new Address($id ?? Uuid::v7()->toRfc4122(), $user, $this->input->read($body));
            } else {
                if ([] !== $body || !$current instanceof Address) {
                    throw new Rejected(Rejection::InvalidRequest);
                }
                $address = $current;
            }
            $other = 'remove' === $action && $id === $book->default ? $this->store->oldestOther($book) : null;
            $next = $book->changed($action, $address->id, $other?->id, Uuid::v7()->toRfc4122());
            $this->transaction->runWriting(function () use ($next, $action, $address): void {
                $this->store->save($next, $action, $address, $this->clock->now());
            });

            return $address->id;
        });
    }
}
