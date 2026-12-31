<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\GetGreeting;
use App\Core\Site\Presentation\Api\Resource\Greeting;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<Greeting> */
final readonly class GreetingProvider implements ProviderInterface
{
    public function __construct(private GetGreeting $getGreeting)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): Greeting
    {
        $name = ($this->getGreeting)();

        return null === $name ? throw new NotFoundHttpException(headers: ['Cache-Control' => 'no-store']) : new Greeting($name);
    }
}
