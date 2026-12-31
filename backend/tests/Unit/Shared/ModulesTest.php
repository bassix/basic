<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\ModulePermissionCatalog;
use App\Core\Identity\Infrastructure\ProjectPermissionCatalog;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

#[Group('critical')]
final class ModulesTest extends TestCase
{
    public function testManifestDefaultsAndProjectAvailabilityOverrideStoredChoices(): void
    {
        $starter = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', __FILE__ . '.absent');
        $mail = ['mail.accounts.read', 'mail.accounts.write', 'mail.outbox.read', 'mail.outbox.manage', 'mail.status.read.editorial', 'mail.status.read.service'];
        self::assertSame($mail, $starter['email']['actions']);
        self::assertSame([], array_intersect($mail, $starter['admin']['actions']));
        self::assertTrue($starter['newsletter']['default']);
        self::assertTrue($starter['statistics']['default']);
        self::assertTrue($starter['contact']['default']);
        self::assertTrue($starter['blog']['default']);
        self::assertFalse($starter['comments']['default']);
        self::assertFalse($starter['comments']['available']);
        // R-31-69: the customer area is neither available nor on by default, and it needs Customers and E-mail.
        self::assertSame([false, false, ['customers', 'email']], [$starter['customer_account']['available'], $starter['customer_account']['default'], $starter['customer_account']['requires']]);
        self::assertSame(['/api/customer', '/api/admin/customer-registrations'], $starter['customer_account']['routes']);
        $file = $this->file("modules:\n  newsletter: { default: false }\n  statistics: { available: false }\n");

        try {
            $definitions = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', $file);
            self::assertCount(12, $definitions);
            $states = self::createStub(ModuleStates::class);
            $states->method('active')->willReturn(null);
            $gate = new ModuleGate($definitions, $states, new NullLogger());
            self::assertFalse($gate->isActive('newsletter'));
            self::assertFalse($gate->isActive('statistics'));
            self::assertTrue($gate->isActive('contact'));
            self::assertTrue($gate->allowsPath('/api/newsletter-other'));
            self::assertFalse($gate->isActive('customer_account'));
            self::assertFalse($gate->isAvailable('customer_account'));
            self::assertTrue($gate->isAvailable('contact'));
            self::assertFalse($gate->allowsPath('/api/customer'));
            self::assertFalse($gate->allowsPath('/api/customer/session'));
            self::assertFalse($gate->allowsPath('/api/%63ustomer/login', 'POST'));
            self::assertTrue($gate->allowsPath('/api/customers'), 'The prefix ends at a segment boundary.');
            self::assertFalse($gate->allowsPath('/api/%6eewsletter/lists'));
            self::assertFalse($gate->allowsPath('/newsletter/confirm/token'), 'The GET page belongs to SSR, not a backend route exemption.');
            self::assertTrue($gate->allowsPath('/api/newsletter/confirm', 'POST'));
            self::assertFalse($gate->allowsPath('/newsletter/subscribe'));
            $subscriber = '/api/admin/newsletter/subscribers/019a0000-0000-7000-8000-000000000001';
            self::assertTrue($gate->allowsPath($subscriber, 'DELETE'));
            self::assertTrue($gate->allowsPath($subscriber));
            self::assertTrue($gate->allowsPath($subscriber . '/export'));
            self::assertFalse($gate->allowsPath($subscriber . '/export', 'DELETE'));

            foreach (['/', '/export/other', '%2Fother', '%0A'] as $suffix) {
                self::assertFalse($gate->allowsPath($subscriber . $suffix));
            }

            self::assertFalse($gate->allowsPath('/api/newsletter/preferences-other', 'POST'));
            $statesOn = self::createStub(ModuleStates::class);
            $statesOn->method('active')->willReturn(true);
            $gate = new ModuleGate($definitions, $statesOn, new NullLogger());
            self::assertTrue($gate->isActive('newsletter'));
            self::assertFalse($gate->isActive('statistics'));
            $this->expectException(\OutOfBoundsException::class);
            $gate->change('statistics', true, 'admin');
        } finally {
            unlink($file);
        }
    }

    /** @return iterable<string, array{string}> */
    public static function invalidModules(): iterable
    {
        yield 'wrong root' => ['false'];

        yield 'misspelled root' => ['module: {}'];

        yield 'unknown module' => ['modules: { missing: { default: false } }'];

        yield 'invalid type' => ["modules: { newsletter: { default: 'false' } }"];

        yield 'core unavailable' => ['modules: { website: { available: false } }'];

        yield 'unknown field' => ['modules: { newsletter: { active: false } }'];
    }

    #[DataProvider('invalidModules')]
    public function testInvalidProjectModulesFailLoudly(string $yaml): void
    {
        $file = $this->file($yaml);

        try {
            $this->expectException(\InvalidArgumentException::class);
            ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', $file);
        } finally {
            unlink($file);
        }
    }

    public function testOptionalInstallationOverrideIsAppliedAfterProjectData(): void
    {
        $manifest = \dirname(__DIR__, 3) . '/config/modules.yaml';
        $project = $this->file('modules: { customers: { available: false, default: false } }');
        $installation = $this->file('modules: { customers: { available: true } }');

        try {
            $definitions = ModuleManifest::load($manifest, $project);
            self::assertSame($definitions, ModuleManifest::load($manifest, $project, ''));
            self::assertFalse($definitions['customers']['available']);
            $definitions = ModuleManifest::load($manifest, $project, $installation);
            self::assertTrue($definitions['customers']['available']);
            self::assertFalse($definitions['customers']['default']);
        } finally {
            unlink($project);
            unlink($installation);
        }
    }

    /** The pin of the test environment (#2111): the starter modules keep the starter manifest, the project's own modules stay. */
    public function testPinnedStarterModulesIgnoreTheProjectFileButKeepProjectModulesAndTheInstallationOverride(): void
    {
        $manifest = \dirname(__DIR__, 3) . '/config/modules.yaml';
        $starter = ModuleManifest::load($manifest, __FILE__ . '.absent');
        $project = $this->file(<<<'YAML'
            modules:
                newsletter: { available: false }
                statistics: { default: false }
                project_extra: { context: Extra, actions: ['project.extra.read'], routes: ['/api/admin/project/extra'], privacy: none }
            YAML);
        $installation = $this->file('modules: { statistics: { default: false }, project_extra: { available: false } }');

        try {
            $pinned = ModuleManifest::load($manifest, $project, null, true);
            self::assertSame($starter['newsletter'], $pinned['newsletter']);
            self::assertSame($starter['statistics'], $pinned['statistics']);
            self::assertTrue($pinned['project_extra']['available']);
            self::assertSame([...array_keys($starter), 'project_extra'], array_keys($pinned));

            $installed = ModuleManifest::load($manifest, $project, $installation, true);
            self::assertFalse($installed['statistics']['default'], 'The installation override still applies after the pin.');
            self::assertFalse($installed['project_extra']['available']);
            self::assertTrue($installed['newsletter']['available']);
        } finally {
            unlink($project);
            unlink($installation);
        }
    }

    /** Outside the test environment nothing changes: the project's file switches the starter module off. */
    public function testWithoutThePinTheProjectFileSwitchesStarterModulesOff(): void
    {
        $project = $this->file('modules: { newsletter: { available: false }, statistics: { default: false } }');

        try {
            $definitions = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', $project);
            self::assertFalse($definitions['newsletter']['available']);
            self::assertFalse($definitions['statistics']['default']);
            $states = new class() implements ModuleStates {
                public function active(string $id): ?bool
                {
                    return null;
                }
                public function save(string $id, bool $active): void
                {
                }
            };
            $gate = new ModuleGate($definitions, $states, new NullLogger());
            self::assertFalse($gate->isActive('newsletter'));
            self::assertFalse($gate->allowsPath('/api/newsletter/subscribe', 'POST'));
            self::assertFalse($gate->isActive('statistics'));
        } finally {
            unlink($project);
        }
    }

    #[DataProvider('invalidModules')]
    public function testInstallationOverrideUsesTheSameValidationAsProjectData(string $yaml): void
    {
        $file = $this->file($yaml);

        try {
            $this->expectException(\InvalidArgumentException::class);
            ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', __FILE__ . '.absent', $file);
        } finally {
            unlink($file);
        }
    }

    public function testInstallationOverrideRequiresAnAbsoluteReadableFile(): void
    {
        $file = $this->file('modules: {}');
        chmod($file, 0o000);

        try {
            $paths = ['relative.yaml', $file . '.absent', \dirname($file)];

            // Root can read mode-000 files; exercise the unreadable case where the host can enforce it.
            if (!is_readable($file)) {
                $paths[] = $file;
            }

            foreach ($paths as $path) {
                try {
                    ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', __FILE__ . '.absent', $path);
                    self::fail('An invalid installation override was accepted.');
                } catch (\InvalidArgumentException $error) {
                    self::assertSame('APP_MODULES_OVERRIDE must name a readable file at an absolute path.', $error->getMessage());
                }
            }
        } finally {
            chmod($file, 0o600);
            unlink($file);
        }
    }

    public function testProjectActionsMergeAndInactiveActionsAreRemovedForEveryProfile(): void
    {
        $file = $this->file("profiles: { editorial: ['project.read', 'project.read'], admin: ['project.write'] }");

        try {
            $catalog = new ProjectPermissionCatalog(new CorePermissionCatalog(), ProjectPermissionCatalog::load($file));
            self::assertContains('project.read', $catalog->actionsFor(Profile::Editorial));
            self::assertNotContains('project.write', $catalog->actionsFor(Profile::Contact));
            self::assertContains('project.write', $catalog->actionsFor(Profile::Admin, Profile::Editorial));
            self::assertSame(1, \count(array_keys($catalog->actionsFor(Profile::Editorial), 'project.read', true)));
            $states = self::createStub(ModuleStates::class);
            $states->method('active')->willReturn(false);
            $definitions = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', __FILE__ . '.absent');
            $filtered = new ModulePermissionCatalog($catalog, new ModuleGate($definitions, $states, new NullLogger()));

            foreach (Profile::cases() as $profile) {
                $actions = $filtered->actionsFor($profile);
                self::assertSame([], array_intersect(array_diff([...$definitions['newsletter']['actions'], ...$definitions['statistics']['actions'], ...$definitions['contact']['actions']], ['newsletter.subscribers.read', 'newsletter.subscribers.write', 'newsletter.export', 'newsletter.erase', 'contact.read', 'contact.delete']), $actions));

                foreach (['newsletter.subscribers.read', 'newsletter.subscribers.write', 'newsletter.export', 'newsletter.erase'] as $action) {
                    self::assertSame(Profile::Admin === $profile, \in_array($action, $actions, true));
                }

                self::assertSame(Profile::Admin === $profile, \in_array('contact.read', $actions, true));
                self::assertSame(Profile::Admin === $profile, \in_array('contact.delete', $actions, true));
                self::assertSame(Profile::Admin === $profile, \in_array('modules.write', $actions, true));
                self::assertSame(Profile::Admin === $profile, \in_array('modules.read', $actions, true));
            }
            self::assertContains('project.read', $filtered->actionsFor(Profile::Editorial));
            $gate = new ModuleGate($definitions, $states, new NullLogger());
            $contact = '/api/admin/contact-requests/019a0000-0000-7000-8000-000000000001';
            self::assertTrue($gate->allowsPath($contact, 'DELETE'));
            self::assertTrue($gate->allowsPath($contact));
            self::assertTrue($gate->allowsPath($contact . '/conversation'));
            $attachment = $contact . '/attachments/019a0000-0000-7000-8000-000000000002';
            self::assertTrue($gate->allowsPath($attachment));
            self::assertTrue($gate->allowsPath($attachment, 'HEAD'));
            self::assertFalse($gate->allowsPath($contact, 'PATCH'));
            self::assertFalse($gate->allowsPath($contact . '/attachments/file', 'DELETE'));

            foreach (['POST', 'PATCH', 'DELETE'] as $method) {
                self::assertFalse($gate->allowsPath($contact . '/conversation', $method));
                self::assertFalse($gate->allowsPath($attachment, $method));
            }

            foreach (['/other', '/', '%0A'] as $suffix) {
                self::assertFalse($gate->allowsPath($attachment . $suffix));
                self::assertFalse($gate->allowsPath($contact . '/conversation' . $suffix));
            }

            foreach (['contact', 'newsletter'] as $id) {
                $module = $definitions[$id];
                self::assertSame([], array_intersect($module['always_actions'], $gate->filterActions(array_values(array_diff($module['actions'], [$module['always_actions_requires']])))));
                self::assertSame($module['always_actions'], $gate->filterActions($module['always_actions']));
            }
        } finally {
            unlink($file);
        }
    }

    public function testPrivacyPrerequisiteMustBeARetainedModuleAction(): void
    {
        $manifest = <<<'YAML'
            modules:
                sample:
                    context: Sample
                    kind: optional
                    default: true
                    actions: [[contact.read, contact.status, contact.delete]]
                    routes: []
                    always_actions: [contact.read, contact.delete]
                    always_actions_requires: contact.delete
            YAML;

        foreach (['123', 'contact.status'] as $invalid) {
            $file = $this->file(str_replace('always_actions_requires: contact.delete', 'always_actions_requires: ' . $invalid, $manifest));

            try {
                ModuleManifest::load($file, __FILE__ . '.absent');
                self::fail('Invalid privacy prerequisite accepted.');
            } catch (\InvalidArgumentException $error) {
                self::assertSame('The required action must be an always-available module action.', $error->getMessage());
            } finally {
                unlink($file);
            }
        }
    }

    public function testDisabledStarterModuleFiltersExtraGrantsEvenIfTheyBypassValidation(): void
    {
        $definitions = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', '');
        $project = new ProjectPermissionCatalog(new CorePermissionCatalog(), [
            Profile::Editorial->value => ['newsletter.custom', 'newsletter.export', 'newsletters.custom', 'blog.custom'],
        ]);
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturnCallback(static fn (string $id): ?bool => match ($id) {
            'newsletter', 'blog' => false,
            default              => null,
        });
        $effective = new ModulePermissionCatalog($project, new ModuleGate($definitions, $states, new NullLogger()));
        $actions = $effective->actionsFor(Profile::Editorial);
        self::assertContains('newsletter.custom', $project->actionsFor(Profile::Editorial));
        self::assertNotContains('newsletter.custom', $actions);
        self::assertNotContains('newsletter.export', $actions);
        self::assertContains('newsletters.custom', $actions);
        self::assertNotContains('blog.custom', $actions);
        self::assertContains('blog.read', $actions);
    }

    public function testProjectPermissionLoaderNamesTheFileAndUndeclaredStarterAction(): void
    {
        $file = $this->file('profiles: { editorial: [newsletter.custom] }');

        try {
            $this->expectException(\InvalidArgumentException::class);
            $this->expectExceptionMessageIsOrContains("$file: newsletter.custom");
            ProjectPermissionCatalog::load($file);
        } finally {
            unlink($file);
        }
    }

    /** @return iterable<string, array{string}> */
    public static function invalidPermissions(): iterable
    {
        yield 'wrong root' => ['false'];

        yield 'misspelled root' => ['profile: {}'];

        yield 'unknown profile' => ['profiles: { editor: [project.read] }'];

        yield 'non-string action' => ['profiles: { editorial: [123] }'];

        yield 'starter escalation' => ['profiles: { editorial: [modules.write] }'];

        yield 'undeclared newsletter action' => ['profiles: { editorial: [newsletter.secret] }'];

        yield 'undeclared customer action' => ['profiles: { contact: [customers.invite.all] }'];

        yield 'undeclared shared content action' => ['profiles: { contact: [blog.secret] }'];

        yield 'starter repeat' => ['profiles: { admin: [newsletter.erase] }'];

        yield 'invalid list' => ['profiles: { contact: project.read }'];
    }

    #[DataProvider('invalidPermissions')]
    public function testProjectPermissionsCannotWidenStarterGrants(string $yaml): void
    {
        $file = $this->file($yaml);

        try {
            $this->expectException(\InvalidArgumentException::class);
            ProjectPermissionCatalog::load($file);
        } finally {
            unlink($file);
        }
    }
    private function file(string $yaml): string
    {
        $file = tempnam(sys_get_temp_dir(), 'modules-');
        self::assertIsString($file);
        file_put_contents($file, $yaml);

        return $file;
    }
}
