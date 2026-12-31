<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\CustomerAccount\Application\UnknownRegistration;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerRegistration;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * Trash, restore and permanent deletion of a registration. Permission, `admin.access` and the fresh password are
 * checked by the action guard from the operation's route defaults before any body is read.
 *
 * @implements ProcessorInterface<mixed, CustomerRegistration|null>
 */
final readonly class RegistrationAdminProcessor implements ProcessorInterface
{
    public function __construct(private ManageRegistrations $registrations, private ModuleGate $modules, private TokenStorageInterface $tokens)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?CustomerRegistration
    {
        $actor = $this->tokens->getToken()?->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();
        $id = $uriVariables['id'] ?? null;

        if (!\is_string($id) || !$this->modules->isActive(ModuleRegistry::CUSTOMERS)) {
            throw new NotFoundHttpException();
        }
        $id = strtolower($id);
        $version = JsonBody::object($context['request'] ?? null, members: ['version'])['version'] ?? null;

        if (!\is_int($version) || $version < 1) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'version', 'code' => 'invalid']]);
        }

        try {
            if ($operation instanceof Delete) {
                $this->registrations->delete($actor, $id, $version);

                return null;
            }

            return CustomerRegistration::of(match (basename($operation instanceof HttpOperation ? $operation->getUriTemplate() ?? '' : '')) {
                'trash'   => $this->registrations->trash($actor, $id, $version),
                'restore' => $this->registrations->restore($actor, $id, $version),
                default   => throw new NotFoundHttpException(),
            });
        } catch (UnknownRegistration) {
            throw new NotFoundHttpException();
        }
    }
}
