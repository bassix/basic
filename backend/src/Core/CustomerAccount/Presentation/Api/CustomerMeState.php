<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerMe;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\CustomerAccount\Presentation\Security\StillSignedIn;
use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Customers\Application\Person\OwnProfileView;
use App\Core\Identity\Application\Area\EmailChangeLinks;
use App\Core\Shared\Application\AccountWriteAdmission;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * Reads and changes the details of the session's person and of their customer. The ids come from the session, never from
 * the request, so nobody reads or changes another person here.
 *
 * @implements ProviderInterface<CustomerMe>
 * @implements ProcessorInterface<mixed, CustomerMe>
 */
final readonly class CustomerMeState implements ProviderInterface, ProcessorInterface
{
    public function __construct(
        private TokenStorageInterface $tokens,
        private OwnProfile $profile,
        private StillSignedIn $signedIn,
        private EmailChangeLinks $links,
        private AccountWriteAdmission $budget,
        private Clock $clock,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerMe
    {
        $user = $this->user();

        return $this->me($user, $this->profile->of($user->personId));
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): CustomerMe
    {
        $user = $this->user();
        $body = JsonBody::object($context['request'] ?? null);
        $this->budget->admit();

        return $this->me($user, $this->profile->change($user->personId, $body, $this->signedIn->of($user)));
    }

    private function me(CustomerUser $user, ?OwnProfileView $profile): CustomerMe
    {
        if (!$profile instanceof OwnProfileView) {
            // The firewall reloads the account on every request; somebody who vanished in between is signed out.
            throw new AccessDeniedException();
        }
        $pending = $this->links->pending($user->id, $user->securityVersion, $this->clock->now());

        return CustomerMe::of($user->id, $profile, $pending);
    }

    private function user(): CustomerUser
    {
        $user = $this->tokens->getToken()?->getUser();

        return $user instanceof CustomerUser ? $user : throw new AccessDeniedException();
    }
}
