<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use App\Core\Site\Application\SiteBrandReader;
use Symfony\Component\Uid\Uuid;

/**
 * Creates the first personal admin account from the console (R-32-12): `active`, profile `ROLE_ADMIN`, a generated
 * password that the caller shows once and that is stored only as its Argon2id hash. An existing address is never
 * changed, rolled over or given a new password.
 */
final readonly class CreateAdmin
{
    public function __construct(
        private Users $users,
        private PasswordHasher $hasher,
        private PasswordGenerator $passwords,
        private SiteBrandReader $brand,
        private Clock $clock,
    ) {
    }

    /**
     * @return string the generated password in plain text, for the caller to show once
     *
     * @throws InvalidAccountData
     * @throws EmailAlreadyInUse
     */
    public function __invoke(string $email): string
    {
        try {
            $address = EmailAddress::fromString($email);
        } catch (InvalidEmailAddress $exception) {
            throw InvalidAccountData::from($exception);
        }

        if ($this->users->byEmail($address) instanceof User) {
            throw new EmailAlreadyInUse();
        }
        $password = $this->passwords->generate();
        $locale = ($this->brand)()->defaultLocale ?? 'en';

        $this->users->add(User::active(Uuid::v7()->toRfc4122(), $address, [Profile::Admin], $this->hasher->hash($password), $locale, $this->clock->now()));

        return $password->reveal();
    }
}
