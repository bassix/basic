<?php

declare(strict_types=1);

namespace App\Tests\Unit\Content;

use App\Core\Content\Presentation\Api\NavigationTiming;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;

#[Group('critical')]
final class NavigationTimingTest extends TestCase
{
    /** @param list<int|float|string> $roots */
    #[DataProvider('rootDurations')]
    public function testReportsOnlyIntegerAndFloatRootDurations(array $roots, string $expectedRoots): void
    {
        $request = new Request();
        $request->attributes->set('_content_navigation_started', hrtime(true));
        $request->attributes->set('_content_navigation_roots', $roots);
        $response = new Response();
        $event = new ResponseEvent(self::createStub(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST, $response);
        new NavigationTiming('test')($event);

        $timing = $response->headers->get('Server-Timing');
        self::assertNotNull($timing);
        self::assertMatchesRegularExpression('/^navigation;dur=\d+\.\d{2}' . preg_quote($expectedRoots, '/') . '$/D', $timing);
    }

    /** @return iterable<string, array{list<int|float|string>, string}> */
    public static function rootDurations(): iterable
    {
        yield 'whole milliseconds' => [[2, 3], ', navigation-main;dur=2.00, navigation-footer;dur=3.00'];

        yield 'whole main milliseconds' => [[2, 3.25], ', navigation-main;dur=2.00, navigation-footer;dur=3.25'];

        yield 'whole footer milliseconds' => [[2.25, 3], ', navigation-main;dur=2.25, navigation-footer;dur=3.00'];

        yield 'numeric string' => [['2', 3.25], ''];

        yield 'missing footer' => [[2], ''];
    }
}
