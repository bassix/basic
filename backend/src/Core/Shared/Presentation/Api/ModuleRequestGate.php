<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSchema;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\KernelEvents;

/** Before mutation checks, routing and authentication: an off module looks like an unknown resource. */
#[AsEventListener(event: KernelEvents::REQUEST, priority: 64)]
final readonly class ModuleRequestGate
{
    public function __construct(private ModuleGate $modules, private ModuleSchema $schema)
    {
    }

    public function __invoke(RequestEvent $event): void
    {
        try {
            $this->check($event);
        } catch (\Throwable $failure) {
            // The gate stays closed; the note lets the answer tell a database that is away from a fault of the route.
            $event->getRequest()->attributes->set(ModuleGate::UNCHECKED, $failure);

            throw $failure;
        }
    }

    private function check(RequestEvent $event): void
    {
        $path = rawurldecode($event->getRequest()->getPathInfo());

        if ($event->isMainRequest() && 1 === preg_match('~^/api/admin/modules/([a-z][a-z0-9_]{0,31})/settings$~D', $path, $match)) {
            $id = $match[1];
            $live = $event->getRequest()->isMethodSafe() && $this->schema->hasLiveSettings($id);

            if ((!$live && !isset($this->schema->fields[$id])) || !$this->modules->isActive($id)) {
                throw new NotFoundHttpException();
            }
        }

        if ($event->isMainRequest() && !$this->modules->allowsPath($event->getRequest()->getPathInfo(), $event->getRequest()->getMethod())) {
            throw new NotFoundHttpException();
        }
    }
}
