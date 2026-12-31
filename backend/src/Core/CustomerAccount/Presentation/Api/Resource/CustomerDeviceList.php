<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerDeviceState;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** The devices a customer is signed in on (plan 31, section 6.1), this one first. */
#[ApiResource(shortName: 'CustomerDeviceList', operations: [new Get(
    uriTemplate: '/customer/devices',
    defaults: ['_action' => AccountActions::ACCESS],
    stateless: false,
    openapi: new Operation(
        responses: [
            '200' => new Response('`{items: [{id, label, createdAt, lastUsedAt, rememberedUntil, current}], total, page, pages}`; 20 per page, `?page=`.'),
            '401' => new Response('No valid customer session.'),
            '404' => new Response('The customer area is unavailable or off.'),
        ],
        summary: 'Lists the devices the customer account is signed in on.',
    ),
    provider: CustomerDeviceState::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerDeviceList
{
    /** @param list<CustomerDeviceView> $items */
    public function __construct(public array $items, public int $total, public int $page, public int $pages)
    {
    }
}
