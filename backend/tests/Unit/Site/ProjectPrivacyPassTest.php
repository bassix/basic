<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\MarkdownComments;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Core\Shared\Application\ProjectPrivacy;
use App\Core\Shared\Application\ProjectRetention;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Site\Infrastructure\ProjectPrivacyPass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\Filesystem\Filesystem;

#[Group('critical')]
final class ProjectPrivacyPassTest extends TestCase
{
    private string $root;

    #[\Override]
    protected function setUp(): void
    {
        $this->root = sys_get_temp_dir() . '/project-privacy-' . bin2hex(random_bytes(6));
        mkdir($this->root . '/backend', 0o700, true);
        mkdir($this->root . '/content/project/legal/de/modules', 0o700, true);
    }

    #[\Override]
    protected function tearDown(): void
    {
        new Filesystem()->remove($this->root);
    }

    public function testTheOnlyOfferedLanguageCompilesVerbatim(): void
    {
        $text = "## Support\n\n100% %kernel.project_dir%";
        $builder = $this->compile($text, ['de']);
        $arguments = $builder->getDefinition(ProjectPrivacy::class)->getArguments();
        $disclosures = $builder->getParameterBag()->unescapeValue($arguments[2]);
        self::assertSame(['texts' => ['de' => $text], 'providers' => ['support.example.org']], $disclosures['project_help']);
    }

    public function testTheSecondLanguageIsRequiredEvenWhenTheFirstExists(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('project_help in nl');
        $this->compile('Support', ['de', 'nl']);
    }

    #[TestWith([" \n"])]
    #[TestWith(["\xff"])]
    #[TestWith(['<!-- /section:project_help -->'])]
    #[TestWith(['{{operator.private}}'])]
    #[TestWith(['# Replacement title'])]
    public function testInvalidFragmentsStopTheBuild(string $text): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('project_help in de');
        $this->compile($text, ['de']);
    }

    #[TestWith(['privacy: none'])]
    #[TestWith(['privacy: fragment, personal_data: true'])]
    #[TestWith(['privacy: fragment, provider: [support.example.org]'])]
    public function testRecordedServiceUseCannotBeOmittedFromTheManifest(string $privacy): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('Undeclared service use for project_help');
        $this->compile('Support', ['de'], $privacy);
    }

    /** @param list<string> $locales */
    private function compile(string $text, array $locales, string $privacy = 'privacy: fragment, personal_data: true, provider: [support.example.org]'): ContainerBuilder
    {
        $file = $this->root . '/backend/modules.yaml';
        $retention = 'privacy: none' === $privacy ? '' : ', retained_probe: ' . SupportRecords::class;
        file_put_contents($file, "modules:\n  project_help: { context: Help, actions: [], routes: [], $privacy$retention }");
        file_put_contents($this->root . '/content/project/legal/de/modules/project_help.md', $text);
        $builder = new ContainerBuilder();
        $builder->setParameter('kernel.project_dir', $this->root . '/backend');
        $builder->setParameter('app.locales', $locales);
        $builder->setParameter('app.modules', ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', $file));
        $builder->register(SupportRecords::class)->setAutoconfigured(true);
        $builder->register(ProjectPrivacy::class)->setPublic(true)->setArgument('$languages', new SiteLanguages($locales))->setArgument('$markdown', new LegalMarkdown(self::createStub(MarkdownRenderer::class), self::createStub(MarkdownComments::class)));
        $builder->addCompilerPass(new ProjectPrivacyPass());
        $builder->compile();

        return $builder;
    }
}

#[AutoconfigureTag('app.project_service', ['module' => 'project_help', 'provider' => 'support.example.org', 'personal_data' => true])]
final class SupportRecords implements ProjectRetention
{
    public function hasStoredData(string $module): bool
    {
        return false;
    }
}
