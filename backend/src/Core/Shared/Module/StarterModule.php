<?php

declare(strict_types=1);

namespace App\Core\Shared\Module;

use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\ModuleDataEraser;
use App\Core\Shared\Application\RetainedModuleData;

/** First-party declarations, independent of installation choices. */
final readonly class StarterModule
{
    /**
     * @param 'platform'|'optional'                                                             $kind
     * @param positive-int|false                                                                $public            website API position or false for private modules
     * @param list<string>|null                                                                 $contentModels     null accepts every model
     * @param list<string>                                                                      $actionPrefixes
     * @param list<list<string>>                                                                $actions           action groups withdrawn together when inactive
     * @param array<string, list<string>>                                                       $grants            default actions by profile, including shared actions
     * @param array{id:string, position:int, label:string, page:string, permission:string}|null $accountEntry
     * @param list<string>                                                                      $routes
     * @param list<string>                                                                      $requires
     * @param list<array{pattern: string, methods: list<string>}>                               $exempt
     * @param list<string>                                                                      $alwaysActions
     * @param list<class-string>                                                                $messages
     * @param list<class-string>                                                                $schedulerTasks
     * @param array<int, string>                                                                $mailKinds         positions preserve the public outbox filter order
     * @param array<string, list<string>>                                                       $statusMail        visible mail kinds by Mail status permission
     * @param list<string>                                                                      $retainedMail      explicit allowlist for storing message bodies
     * @param list<class-string>                                                                $retentionTasks    run even while the module is off
     * @param array<string, list<mixed>>                                                        $settings
     * @param list<class-string<RetainedModuleData>>                                            $probes
     * @param list<class-string<ModuleDataEraser>>                                              $erasers
     * @param class-string<ContentSetSection>|null                                              $contentSetSection
     * @param list<string>                                                                      $deletionLabels    exact displayed names in supported admin languages
     * @param bool                                                                              $announced         false while the module is being built: the Modules page does not list it until an installation makes it available
     */
    public function __construct(
        public string $context,
        public string $kind,
        public array $actions,
        public array $grants,
        public array $routes,
        public array $requires = [],
        public array $exempt = [],
        public array $alwaysActions = [],
        public ?string $alwaysActionsRequires = null,
        public array $messages = [],
        public array $schedulerTasks = [],
        public array $mailKinds = [],
        public array $retainedMail = [],
        public array $settings = [],
        public ?Disclosure $privacy = null,
        public array $probes = [],
        public array $erasers = [],
        public array $deletionLabels = [],
        public bool $deletionRequiresPassword = true,
        public ?string $liveSettingsRead = null,
        public ?array $accountEntry = null,
        public ?string $settingsRead = null,
        public ?string $settingsWrite = null,
        public int $settingsPosition = PHP_INT_MAX,
        public string $id = '',
        public int $position = PHP_INT_MAX,
        public ?PrivacySection $privacySection = null,
        public array $actionPrefixes = [],
        public int|false $public = false,
        public bool $requiresPrivacyConfirmation = false,
        public ?array $contentModels = null,
        public ?string $contentSetSection = null,
        public array $retentionTasks = [],
        public array $statusMail = [],
        public bool $announced = true,
    ) {
    }

    public function ownsAction(string $action): bool
    {
        return array_any($this->actionPrefixes, static fn (string $prefix): bool => str_starts_with($action, $prefix));
    }

    /** @return array<string, mixed> */
    public function manifest(): array
    {
        return [
            'context'                 => $this->context,
            'kind'                    => $this->kind,
            'requires'                => $this->requires,
            'actions'                 => $this->actions,
            'routes'                  => $this->routes,
            'exempt'                  => $this->exempt,
            'always_actions'          => $this->alwaysActions,
            'always_actions_requires' => $this->alwaysActionsRequires,
            'messages'                => $this->messages,
            'scheduler_tasks'         => $this->schedulerTasks,
            'retention_tasks'         => $this->retentionTasks,
        ];
    }
}
