<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Identity\Presentation\Api\Resource\DeviceList;
use App\Core\Identity\Presentation\Api\Resource\DeviceView;
use App\Core\Identity\Presentation\Security\DeviceSession;
use App\Core\Identity\Presentation\Security\StaffRememberMe;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * @implements ProviderInterface<DeviceList>
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class DeviceState implements ProviderInterface, ProcessorInterface
{
    public const string END_OTHERS = '/me/devices/end-others';

    public const string END_ONE = '/me/devices/{id}/end';

    public function __construct(private SignedInDevices $devices, private TokenStorageInterface $tokens, private Clock $clock, private LoggerInterface $securityLogger, private StaffRememberMe $rememberMe)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): DeviceList
    {
        [$request, $user, $current] = $this->identity($context);
        $now = $this->clock->now()->getTimestamp();
        $page = max(1, $request->query->getInt('page', 1));
        $total = $this->devices->countFor($user, $now);
        $page = min($page, max(1, (int) ceil($total / SignedInDevices::PAGE_SIZE)));
        $rows = $this->devices->forUser($user, $now, $page, $current);
        $items = array_map(fn (\App\Core\Identity\Application\SignedInDeviceRecord $row): DeviceView => new DeviceView($row->id, $row->label, gmdate(\DATE_ATOM, $row->createdAt), gmdate(\DATE_ATOM, $row->lastUsedAt), null === $row->rememberUntil ? null : gmdate(\DATE_ATOM, $row->rememberUntil), $row->id === $current), $rows);

        return new DeviceList($items, $total, $page, max(1, (int) ceil($total / SignedInDevices::PAGE_SIZE)));
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        [$request, $user, $current] = $this->identity($context);

        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() : null;

        if (self::END_OTHERS === $template) {
            $this->devices->removeFor($user, $current);
        } elseif (self::END_ONE !== $template) {
            throw new \LogicException('Unknown device operation.');
        } else {
            $id = $uriVariables['id'] ?? null;

            if (!\is_string($id) || !$this->devices->find($id, $user) instanceof \App\Core\Identity\Application\SignedInDeviceRecord) {
                throw new NotFoundHttpException();
            }
            $this->devices->remove($id, $user);

            if ($id === $current) {
                // Plan 31, section 5.2: the end of this device also takes its remember cookie out of the browser.
                $this->rememberMe->clearRememberMeCookie();
                $request->getSession()->invalidate();
                $this->tokens->setToken(null);
            }
        }
        $this->securityLogger->info('Signed-in devices ended.', ['event' => 'device_revoked', 'userId' => $user]);

        return null;
    }

    /**
     * @param array<string, mixed> $context
     *
     * @return array{Request, string, string}
     */
    private function identity(array $context): array
    {
        $request = $context['request'] ?? null;
        $user = $this->tokens->getToken()?->getUserIdentifier();
        $current = $request instanceof Request ? $request->getSession()->get(DeviceSession::KEY) : null;

        if (!$request instanceof Request || null === $user || !\is_string($current)) {
            throw new AccessDeniedException();
        }

        return [$request, $user, $current];
    }
}
