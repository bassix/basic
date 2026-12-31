<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaPublicName;
use App\Core\Media\Domain\MediaAddress;
use App\Tests\Unit\Media\MediaPublicNameTest;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Routing\RouterInterface;

/**
 * A name the rule makes but a route refuses would be a dead address (#2596). The patterns are the ones the router
 * holds, so a change of a route in `MediaBytes` turns this red, not a copy of the pattern in a test.
 */
#[Group('critical')]
final class MediaPublicRoutesTest extends KernelTestCase
{
    public function testEveryNameTheRuleMakesFitsTheTwoPublicRoutes(): void
    {
        $routes = self::getContainer()->get(RouterInterface::class)->getRouteCollection();
        $image = $routes->get('media_public_named_preview')?->compile()->getRegex();
        $document = $routes->get('media_public_document')?->compile()->getRegex();
        $unnamed = $routes->get('media_public_preview')?->compile()->getRegex();
        self::assertIsString($image);
        self::assertIsString($document);
        self::assertIsString($unnamed);
        $id = '019a5ba0-0000-7000-8000-000000000096';
        $hash = str_repeat('a', 64);
        $names = [MediaAddress::IMAGE, MediaAddress::DOCUMENT, '2024', 'team-2024', 'a', str_repeat('z', MediaPublicName::MAX), '1600', 'x-1600', 'con-document'];

        foreach (MediaPublicNameTest::texts() as $case) {
            $names[] = MediaPublicName::from($case[0], $case[2] ?? false);
        }

        foreach (array_filter($names, static fn (string $name): bool => '' !== $name) as $name) {
            self::assertTrue(MediaAddress::validName($name), $name);
            // The last number is the width, also behind a name that ends in a number.
            self::assertSame(1, preg_match($image, MediaAddress::image($id, 'v2-' . $hash, $name, 1600), $match), $name);
            self::assertSame([$name, '1600'], [$match['name'], $match['width']]);
            self::assertSame(1, preg_match($document, (string) MediaAddress::document($id, 'd1-' . $hash, $name, 'application/gzip'), $match), $name);
            self::assertSame([$name, 'tgz'], [$match['name'], $match['extension']]);
        }
        // The address stored with the previews has no name and keeps its own route.
        self::assertSame(1, preg_match($unnamed, MediaAddress::stored($id, 'v2-' . $hash, 1600)));
        self::assertSame(0, preg_match($image, MediaAddress::stored($id, 'v2-' . $hash, 1600)));

        // Upper case, a dot or a longer name was never an address: a 404, not a redirect.
        foreach (['Team', 'a.b', 'a_b', '-a', str_repeat('z', MediaPublicName::MAX + 1)] as $never) {
            self::assertSame(0, preg_match($image, '/media/' . $id . '/v2-' . $hash . '/' . $never . '-1600.webp'), $never);
        }
    }
}
