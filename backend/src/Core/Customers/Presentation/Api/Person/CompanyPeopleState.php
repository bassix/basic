<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Presentation\Api\Resource\Person\CompanyPeople;
use App\Core\Customers\Presentation\Api\Resource\Person\CompanyPersonResult;
use App\Core\Customers\Presentation\Api\Resource\Person\CustomerPerson;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The contact person routes of staff. Permission and fresh password are the action guard's, from the route defaults.
 *
 * @implements ProviderInterface<CompanyPeople>
 * @implements ProcessorInterface<mixed, CompanyPersonResult>
 */
final readonly class CompanyPeopleState implements ProviderInterface, ProcessorInterface
{
    public function __construct(
        private ModuleGate $modules,
        private ManagePeople $manage,
        private People $people,
        private TokenStorageInterface $tokens,
        private AuthorizationCheckerInterface $authorization,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CompanyPeople
    {
        if (!$this->authorization->isGranted('customers.read') || !$this->authorization->isGranted('admin.access')) {
            throw new AccessDeniedException();
        }
        $rows = $this->people->members($this->customer($uriVariables));
        $customer = $rows[0]->customer ?? throw new NotFoundHttpException();
        $items = [];

        foreach ($rows as $record) {
            if (null !== $record->person) {
                $items[] = $this->item($record);
            }
        }

        return new CompanyPeople($items, count($items), ManagePeople::PERSON_LIMIT, $customer->revision);
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): CompanyPersonResult
    {
        $customer = $this->customer($uriVariables);
        $actor = $this->tokens->getToken()?->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $body = JsonBody::object($context['request'] ?? null, strictNames: true);
        $id = $uriVariables['personId'] ?? null;
        $target = is_string($id) ? new PersonId(strtolower($id)) : null;

        try {
            if (!$target instanceof PersonId) {
                $record = $this->manage->addContactPerson($actor, $customer, $body);
            } elseif ($operation instanceof Patch) {
                $version = $body['version'] ?? null;
                unset($body['version']);
                $record = $this->manage->edit($actor, $customer->value, ['version' => $version, PersonInput::MAIN => $body], $target);
            } else {
                $record = $this->manage->promote($actor, $customer, $target, PersonInput::version($body));
            }

            return new CompanyPersonResult($record->person->id ?? throw new UnknownPerson(), $record->customer->revision, $this->item($record));
        } catch (UnknownPerson) {
            throw new NotFoundHttpException();
        }
    }

    /** @return array<string,mixed> */
    private function item(PersonRecord $record): array
    {
        $main = $record->customer->mainPersonId === $record->person?->id;
        $actions = [];

        if ($record->canManagePersons()) {
            if ($this->authorization->isGranted('customers.write')) {
                $actions = $main ? ['edit'] : ['edit', 'main'];
            }

            if ($this->authorization->isGranted('customers.delete')) {
                $actions[] = 'delete';
            }
        }

        return (CustomerPerson::of($record, accounts: $this->modules->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT))->mainPerson ?? throw new \LogicException('Missing person.')) + ['main' => $main, 'actions' => $actions];
    }

    /** @param array<string, mixed> $uriVariables */
    private function customer(array $uriVariables): CustomerId
    {
        $id = $uriVariables['id'] ?? null;

        return \is_string($id) ? new CustomerId(strtolower($id)) : throw new NotFoundHttpException();
    }
}
