<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

/**
 * What the guides tell a project to set in config/project/services.yaml must not turn the starter's own tests red
 * (issue 3037): config/pins/test.yaml gives them the value of the starter back.
 */
#[Group('critical')]
final class ProjectSettingsArePinnedTest extends TestCase
{
    /** Named in the guides and safe without a pin, with the reason. */
    private const array WITHOUT_PIN = [
        'app.mail_logo_version'             => 'MailLogoAssertions reads the value of the project',
        'app.sitemap.public_project_routes' => 'adds nothing without a SitemapEntries class of the project, whose own tests need the routes',
    ];

    public function testEverySettingTheGuidesNameIsPinnedForTheStarterTests(): void
    {
        $root = \dirname(__DIR__, 4);
        $pins = $this->yaml($root . '/backend/config/pins/test.yaml');
        $chapters = glob($root . '/docs/extension-points/*.md');
        self::assertIsArray($chapters);
        $guides = [$root . '/docs/build-out-guide.md', ...$chapters];
        $text = implode("\n", array_map(static fn (string $file): string => (string) file_get_contents($file), $guides));
        $named = array_filter(
            array_keys($this->yaml($root . '/backend/config/services.yaml')['parameters']),
            static fn (string $name): bool => 1 === preg_match('/(?<![\w.])' . preg_quote($name, '/') . '(?![\w]|\.\w)/', $text),
        );
        self::assertContains('app.contact.require_acknowledgement', $named, 'The guides or the parameters were not read.');
        self::assertSame([], array_values(array_diff($named, array_keys($pins['parameters']), array_keys(self::WITHOUT_PIN))), 'Pin these in config/pins/test.yaml, or say in WITHOUT_PIN why no starter test needs it.');

        // Services a guide lets a project give arguments, written `NavigationSeeder::$defaults`.
        preg_match_all('/`([A-Z]\w+)::\$\w+`/', $text, $matches);
        $services = array_map(static fn (string $id): string => basename(str_replace('\\', '/', $id)), array_keys($pins['services']));
        self::assertContains('NavigationSeeder', $matches[1]);
        self::assertSame([], array_values(array_diff(array_unique($matches[1]), $services)), 'Pin these services in config/pins/test.yaml.');
    }

    /** @return array{parameters: array<string, mixed>, services: array<string, mixed>} */
    private function yaml(string $file): array
    {
        $parsed = Yaml::parseFile($file, Yaml::PARSE_CUSTOM_TAGS|Yaml::PARSE_CONSTANT);
        self::assertIsArray($parsed);

        return ['parameters' => (array) ($parsed['parameters'] ?? []), 'services' => (array) ($parsed['services'] ?? [])];
    }
}
