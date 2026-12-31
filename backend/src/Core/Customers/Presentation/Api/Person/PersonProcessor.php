<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Customers\Application\Person\CustomerAddresses;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\PersonDirectory;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\UnknownAddress;
use App\Core\Customers\Application\Person\UnknownContact;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Presentation\Api\Resource\Person\CustomerPerson;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The staff writes on customers of the person model. Permission, `admin.access` and the fresh password are checked by
 * the action guard from the operation's route defaults before any body is read.
 *
 * @implements ProcessorInterface<mixed, CustomerPerson|JsonResponse|null>
 */
final readonly class PersonProcessor implements ProcessorInterface
{
    private const int BULK_MAX_BYTES = 16000;

    /** Room for every id one share may name. */
    private const int SHARE_MAX_BYTES = 65536;

    public function __construct(private ModuleGate $modules, private ManagePeople $people, private PersonDirectory $directory, private CustomerAddresses $addresses, private TokenStorageInterface $tokens, private \App\Core\Shared\Application\CustomerNumbers $numbers)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): CustomerPerson|JsonResponse|null
    {
        $accounts = $this->modules->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT);
        $actor = $this->tokens->getToken()?->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() ?? '' : '';
        $bulk = str_contains($template, '/bulk/');
        $body = JsonBody::object($context['request'] ?? null, match (true) {
            $bulk                           => self::BULK_MAX_BYTES,
            'share' === basename($template) => self::SHARE_MAX_BYTES,
            default                         => 4096,
        }, strictNames: true);

        if ($bulk) {
            $action = basename($template);

            return \in_array($action, ['trash', 'restore', 'delete'], true)
                ? new JsonResponse(['results' => $this->people->bulk($actor, $action, $body)])
                : throw new NotFoundHttpException();
        }
        $id = $uriVariables['id'] ?? null;

        try {
            if (!\is_string($id)) {
                return CustomerPerson::of($this->people->create($actor, $body), accounts: $accounts);
            }
            $id = strtolower($id);

            if ('number' === basename($template)) {
                $this->numbers->correct($actor, false, $id, $body);

                return null;
            }

            if ($operation instanceof Patch) {
                return CustomerPerson::of($this->directory->complete($this->people->edit($actor, $id, $body)), accounts: $accounts);
            }

            if ('share' === basename($template)) {
                $this->addresses->share(new CustomerId($id), $actor, $body);

                return CustomerPerson::of($this->directory->one($id), accounts: $accounts);
            }
            $version = PersonInput::version($body);

            if ($operation instanceof Delete) {
                $person = $uriVariables['personId'] ?? null;
                \is_string($person) ? $this->people->erasePerson($actor, $id, strtolower($person), $version) : $this->people->delete($actor, $id, $version);

                return null;
            }
            match (basename($template)) {
                'trash'   => $this->people->trash($actor, $id, $version),
                'restore' => $this->people->restore($actor, $id, $version),
                default   => throw new NotFoundHttpException(),
            };

            return CustomerPerson::of($this->directory->one($id), accounts: $accounts);
        } catch (UnknownPerson|UnknownAddress|UnknownContact) {
            throw new NotFoundHttpException();
        }
    }
}
