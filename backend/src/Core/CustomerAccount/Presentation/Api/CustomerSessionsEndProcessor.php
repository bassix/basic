<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\EndCustomerSessions;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProcessorInterface<mixed, null> */
final readonly class CustomerSessionsEndProcessor implements ProcessorInterface
{
    public function __construct(private EndCustomerSessions $end, private Security $security, private ModuleGate $modules)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $actor = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();

        // The path belongs to Customers, whose gate answers when that module is off; the customer area answers here.
        if (!$this->modules->isActive(ModuleRegistry::CUSTOMER_ACCOUNT)) {
            throw new NotFoundHttpException();
        }

        return match (($this->end)($actor, ...NamedPerson::in($uriVariables))) {
            EndCustomerSessions::ENDED    => null,
            EndCustomerSessions::INACTIVE => throw new Rejected(Rejection::StateConflict),
            default                       => throw new NotFoundHttpException(),
        };
    }
}
