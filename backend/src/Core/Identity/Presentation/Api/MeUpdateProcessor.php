<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\PendingEmailChange;
use App\Core\Identity\Application\UpdateOwnAccount;
use App\Core\Identity\Presentation\Api\Resource\Me;
use App\Core\Shared\Application\AccountWriteAdmission;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\ModuleGate;

/**
 * `PATCH /api/me` (R-32-33): hands the raw members to UpdateOwnAccount for the account of the session and answers with
 * the new `/api/me` body. Refusals leave as Rejected for the problem listener.
 *
 * @implements ProcessorInterface<mixed, Me>
 */
final readonly class MeUpdateProcessor implements ProcessorInterface
{
    public function __construct(private AccountWriteAdmission $budget, private UpdateOwnAccount $update, private ModuleGate $modules, private PendingEmailChange $pending, #[\Symfony\Component\DependencyInjection\Attribute\Autowire('%app.content_model%')] private string $model = 'v3')
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): Me
    {
        $id = $this->budget->admit();

        $account = ($this->update)($id, JsonBody::object($context['request'] ?? null));

        return Me::of($account, $this->modules->activeIds(), $this->model, ($this->pending)($account));
    }
}
