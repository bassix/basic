<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\CustomerAccount\Application\EndOwnDevices;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerDeviceList;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerDeviceView;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\CustomerAccount\Presentation\Security\StillSignedIn;
use App\Core\Identity\Application\Area\AccountDevices;
use App\Core\Identity\Application\Area\AreaDevice;
use App\Core\Identity\Application\Area\SessionDevice;
use App\Core\Shared\Application\AccountWriteAdmission;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Http\RememberMe\RememberMeHandlerInterface;

/**
 * The device list of a customer and its two endings (plan 31, R-31-21). The store behind `AccountDevices` is the one
 * of the customer area: every row it reads or removes has the entry `account` and belongs to the signed-in account.
 * Which ending it is, the operation says, never the path of the request.
 *
 * @implements ProviderInterface<CustomerDeviceList>
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class CustomerDeviceState implements ProviderInterface, ProcessorInterface
{
    public const string END_ONE = '/customer/devices/{id}/end';

    public const string END_OTHERS = '/customer/devices/end-others';

    public function __construct(
        private AccountDevices $devices,
        private EndOwnDevices $end,
        private StillSignedIn $signedIn,
        private SessionDevice $device,
        private TokenStorageInterface $tokens,
        private AccountWriteAdmission $budget,
        private LoggerInterface $securityLogger,
        #[Autowire(service: 'app.customer_remember_me')]
        private RememberMeHandlerInterface $rememberMe,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerDeviceList
    {
        [$request, $user, $current] = $this->identity($context);
        $page = $this->devices->page($user->id, $request->query->getInt('page', 1), $current);
        $items = array_map(
            static fn (AreaDevice $device): CustomerDeviceView => new CustomerDeviceView(
                $device->id,
                $device->label,
                gmdate(\DATE_ATOM, $device->createdAt),
                gmdate(\DATE_ATOM, $device->lastUsedAt),
                null === $device->rememberedUntil ? null : gmdate(\DATE_ATOM, $device->rememberedUntil),
                $device->current,
            ),
            $page->items,
        );

        return new CustomerDeviceList($items, $page->total, $page->page, $page->pages);
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        [$request, $user, $current] = $this->identity($context);
        $this->budget->admit();
        $stillSignedIn = $this->signedIn->of($user);

        $template = $operation instanceof HttpOperation ? $operation->getUriTemplate() : null;

        if (self::END_OTHERS === $template) {
            $this->end->others($user->customerId, $user->id, $current, $stillSignedIn);
        } elseif (self::END_ONE !== $template) {
            throw new \LogicException('Unknown device operation.');
        } else {
            $id = $uriVariables['id'] ?? null;

            if (!\is_string($id) || !$this->end->one($user->customerId, $user->id, $id, $stillSignedIn)) {
                throw new NotFoundHttpException();
            }

            if ($id === $current) {
                // Section 5.2: the end of this device also takes the cookie of its remembered sign-in out of the
                // browser. The handler is the one of the customer area, so no cookie of the staff area is touched.
                $this->rememberMe->clearRememberMeCookie();
                $request->getSession()->invalidate();
                $this->tokens->setToken(null);
            }
        }
        $this->securityLogger->info('Signed-in devices of a customer ended.', ['event' => 'customer_device_revoked', 'result' => 'success', 'accountId' => $user->id]);

        return null;
    }

    /**
     * @param array<string, mixed> $context
     *
     * @return array{Request, CustomerUser, string} the request, who is signed in and the id of this session's device
     */
    private function identity(array $context): array
    {
        $request = $context['request'] ?? null;
        $user = $this->tokens->getToken()?->getUser();
        $current = $this->device->id();

        if (!$request instanceof Request || !$user instanceof CustomerUser || null === $current) {
            throw new AccessDeniedException();
        }

        return [$request, $user, $current];
    }
}
