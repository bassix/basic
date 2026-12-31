<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\DeviceState;

#[ApiResource(shortName: 'DeviceEnd', operations: [
    new Post(uriTemplate: DeviceState::END_ONE, defaults: ['_action' => 'me.update', '_fresh_password' => true], requirements: ['id' => '[0-9a-f-]{36}'], stateless: false, status: 204, openapi: new Operation(responses: ['204' => new Response('Device ended; its session is refused at its next request.'), '404' => new Response('No own device with this id.')], summary: 'Ends one own device and its remembered sign-in.'), output: false, read: false, deserialize: false, validate: false, processor: DeviceState::class),
    new Post(uriTemplate: DeviceState::END_OTHERS, defaults: ['_action' => 'me.update', '_fresh_password' => true], stateless: false, status: 204, openapi: new Operation(summary: 'Ends every other signed-in device; this device stays signed in.'), output: false, read: false, deserialize: false, validate: false, processor: DeviceState::class),
])]
final class DeviceEnd
{
}
