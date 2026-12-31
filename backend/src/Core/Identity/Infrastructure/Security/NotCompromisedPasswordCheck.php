<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Security;

use App\Core\Identity\Application\LeakedPasswordCheckUnavailable;
use App\Core\Identity\Application\LeakedPasswords;
use App\Core\Identity\Domain\PlainPassword;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Validator\Constraints\NotCompromisedPassword;
use Symfony\Component\Validator\Constraints\NotCompromisedPasswordValidator;
use Symfony\Component\Validator\ConstraintValidatorFactory;
use Symfony\Component\Validator\Validation;
use Symfony\Component\Validator\Validator\ValidatorInterface;
use Symfony\Contracts\HttpClient\Exception\ExceptionInterface;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * Symfony's `NotCompromisedPassword` with `skipOnError: false` (R-95-31): the Have I Been Pwned range API with
 * k-anonymity, only the first five hex characters of the SHA-1 leave the server. Its validator runs on the client
 * `leaked_passwords.client` with 3 seconds per attempt; a transport error, a timeout or a non-2xx answer is tried once
 * more, then this wrapper turns the exception into LeakedPasswordCheckUnavailable (fail closed, 422 for the caller).
 */
final readonly class NotCompromisedPasswordCheck implements LeakedPasswords
{
    private const int ATTEMPTS = 2;

    private const float TIMEOUT = 3.0;

    private ValidatorInterface $validator;

    /**
     * @param string $rangeApi base URL of the range API (LEAKED_PASSWORDS_URL); the native e2e job points it at a stub
     */
    public function __construct(
        HttpClientInterface $leakedPasswordsClient,
        #[Autowire(env: 'LEAKED_PASSWORDS_URL')]
        string $rangeApi = 'https://api.pwnedpasswords.com/',
    ) {
        $client = $leakedPasswordsClient->withOptions(['timeout' => self::TIMEOUT, 'max_duration' => self::TIMEOUT]);
        $endpoint = rtrim($rangeApi, '/') . '/range/%s';
        $this->validator = Validation::createValidatorBuilder()
            ->setConstraintValidatorFactory(new ConstraintValidatorFactory([NotCompromisedPasswordValidator::class => new NotCompromisedPasswordValidator($client, 'UTF-8', true, $endpoint)]))
            ->getValidator();
    }

    public function isLeaked(PlainPassword $password): bool
    {
        for ($attempt = 1;; ++$attempt) {
            try {
                return 0 < \count($this->validator->validate($password->reveal(), new NotCompromisedPassword(skipOnError: false)));
            } catch (ExceptionInterface $exception) {
                if ($attempt >= self::ATTEMPTS) {
                    throw new LeakedPasswordCheckUnavailable('The leaked-password service did not answer.', 0, $exception);
                }
            }
        }
    }
}
