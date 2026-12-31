<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Shared\Application\ModuleDataEraser;

final readonly class EraseContactData implements ModuleDataEraser
{
    public function __construct(private ContactRequests $requests)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        if ('contact' !== $module || 'enquiries' !== $type) {
            return false;
        }
        $request = $this->requests->get($key);

        if ($request instanceof ContactRequest) {
            $this->requests->remove($request);
        }

        return true;
    }
}
