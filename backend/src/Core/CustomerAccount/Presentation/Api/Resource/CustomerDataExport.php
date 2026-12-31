<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerExportState;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** The data export of the signed-in customer (plan 31, sections 6.1 and 13; R-31-70, R-31-72). */
#[ApiResource(shortName: 'CustomerDataExport', operations: [new Get(
    uriTemplate: '/customer/export',
    defaults: ['_action' => AccountActions::EXPORT],
    stateless: false,
    openapi: new Operation(
        responses: [
            '200' => new Response('JSON attachment `account.json` with `no-store` and `nosniff`: the own person fields, address book, account, mails and comments, and what was typed in to register with the address. What staff entered and did not share is not in it, and nothing tells of it.'),
            '401' => new Response('No valid customer session; a staff session does not count. `sign_in_required` for one that ended while the request was on its way.'),
            '404' => new Response('The customer area is unavailable or off.'),
            '429' => new Response('Five exports an hour for the account, with `Retry-After`.'),
            '503' => new Response('The store of the export window is unavailable.'),
        ],
        summary: 'Downloads the own data; five an hour.',
    ),
    output: false,
    provider: CustomerExportState::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final class CustomerDataExport
{
}
