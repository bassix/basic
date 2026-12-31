<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\EmailAlreadyInUse;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Domain\EmailAddress;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineUsers implements Users
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function add(User $user): void
    {
        $this->em->persist($user);

        try {
            $this->em->flush();
        } catch (UniqueConstraintViolationException $exception) {
            throw new EmailAlreadyInUse($exception);
        }
    }

    public function save(User $user): void
    {
        $this->add($user);
    }

    public function remove(User $user): void
    {
        $this->em->remove($user);
        $this->em->flush();
    }

    public function byEmail(EmailAddress $email): ?User
    {
        $user = $this->em->getRepository(User::class)->findOneBy(['email' => $email->value]);

        // Authentication and QA repair must observe offboarding committed by another process, too.
        return $user instanceof User ? $this->byId($user->id) : null;
    }

    public function all(): array
    {
        return array_values($this->em->getRepository(User::class)->findBy([], ['createdAt' => 'ASC', 'id' => 'ASC']));
    }

    public function byId(string $id): ?User
    {
        // An object this entity manager already holds is dropped and read again: the version may have changed in another
        // process (refresh() cannot overwrite the readonly properties).
        $known = $this->em->getUnitOfWork()->tryGetById($id, User::class);

        if ($known instanceof User) {
            $this->em->detach($known);
        }

        return $this->em->find(User::class, $id);
    }

    public function activeAdmins(): array
    {
        $rows = $this->em->getConnection()->fetchAllAssociative('SELECT id, profiles FROM app_user WHERE status = ?', [UserStatus::Active->value]);

        return array_values(array_map(
            static fn (array $row): string => (string) $row['id'],
            array_filter($rows, static fn (array $row): bool => \in_array(Profile::Admin->value, (array) json_decode((string) $row['profiles'], true), true)),
        ));
    }
}
