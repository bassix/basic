<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailAccountVersionConflict;
use App\Core\Mail\Domain\MailAccount;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\OptimisticLockException;

final readonly class DoctrineMailAccounts implements MailAccounts
{
    public function __construct(private EntityManagerInterface $em)
    {
    }
    public function current(): ?MailAccount
    {
        return $this->em->find(MailAccount::class, 'active');
    }
    public function save(MailAccount $account): void
    {
        $this->em->persist($account);

        try {
            $this->em->flush();
        } catch (OptimisticLockException|UniqueConstraintViolationException $exception) {
            throw new MailAccountVersionConflict('The mail account changed; reload before saving.', 0, $exception);
        }
    }
    public function rotate(MailAccount $account): void
    {
        $this->em->flush();
    }
}
