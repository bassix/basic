<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Identity\Application\StaffDirectory;
use App\Core\Identity\Application\UnknownAccount;
use App\Core\Identity\Presentation\Api\Resource\StaffAccount;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * A profile editor may inspect a customer before granting staff access; the Users collection remains staff-only.
 *
 * @implements ProviderInterface<StaffAccount>
 */
final readonly class StaffProfilesProvider implements ProviderInterface
{
    public function __construct(private StaffDirectory $directory)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): StaffAccount
    {
        $id = $uriVariables['id'] ?? null;

        if (!is_string($id)) {
            throw new NotFoundHttpException();
        }

        try {
            return StaffAccount::of($this->directory->one($id));
        } catch (UnknownAccount) {
            throw new NotFoundHttpException();
        }
    }
}
