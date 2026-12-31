<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Identity\Presentation\Api\DeviceState;

#[ApiResource(shortName: 'DeviceList', operations: [new Get(uriTemplate: '/me/devices', defaults: ['_action' => 'me.read'], stateless: false, openapi: new Operation(summary: 'Lists the active devices of this account, including session-only sign-ins.', parameters: [new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'default' => 1])]), normalizationContext: ['skip_null_values' => false], provider: DeviceState::class)])]
final readonly class DeviceList
{
    /** @param list<DeviceView> $items */
    public function __construct(public array $items, public int $total, public int $page, public int $pages)
    {
    }
}
