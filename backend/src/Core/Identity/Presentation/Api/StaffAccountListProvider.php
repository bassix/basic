<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Identity\Application\StaffDirectory;
use App\Core\Identity\Presentation\Api\Resource\StaffAccount;
use App\Core\Identity\Presentation\Api\Resource\StaffAccountList;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;

/** @implements ProviderInterface<StaffAccountList> */
final readonly class StaffAccountListProvider implements ProviderInterface
{
    private const int SEARCH_MAX = 100;

    public function __construct(private StaffDirectory $directory)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): StaffAccountList
    {
        $request = $context['request'] ?? null;
        $query = $request instanceof Request ? $request->query : null;
        $search = $query?->get('q', '');
        $profile = $query?->get('profile', '');
        $status = $query?->get('status', '');
        $includeTrash = $query?->get('includeTrash', '0');

        if (!\is_string($search) || !\is_string($profile) || !\is_string($status) || !\in_array($includeTrash, ['0', '1'], true) || mb_strlen($search) > self::SEARCH_MAX) {
            throw new BadRequestHttpException('Invalid filter.');
        }

        $window = null;

        try {
            $window = AdminListWindow::read($query->all(), 20);

            if ($window instanceof AdminListWindow) {
                $sort = $query->all()['sort'] ?? 'created';
                $direction = $query->all()['direction'] ?? 'asc';

                if (!is_string($sort) || !is_string($direction)) {
                    throw new \InvalidArgumentException('Invalid ordering.');
                }
                $result = $this->directory->page($window, $search, $profile, $status, '1' === $includeTrash, $sort, $direction);

                return new StaffAccountList(array_map(StaffAccount::of(...), $result['items']), $result['total'], $result['page'], $result['pages'], $result['size'], $result['counts']);
            }
            $members = $this->directory->find($search, $profile, $status, '1' === $includeTrash);
        } catch (\InvalidArgumentException) {
            if ($window instanceof AdminListWindow) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'filter', 'code' => 'invalid']]);
            }

            throw new BadRequestHttpException('Invalid filter.');
        }

        return new StaffAccountList(array_map(StaffAccount::of(...), $members));
    }
}
