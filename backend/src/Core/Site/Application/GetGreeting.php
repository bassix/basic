<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\RandomPicker;

final readonly class GetGreeting
{
    public function __construct(private GreetingNames $names, private RandomPicker $random)
    {
    }

    public function __invoke(): ?string
    {
        $names = $this->names->all();

        return [] === $names ? null : $names[$this->random->pickIndex(count($names))];
    }
}
