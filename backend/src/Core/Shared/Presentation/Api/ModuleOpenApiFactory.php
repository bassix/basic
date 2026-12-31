<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** @phpstan-import-type ModuleDefinition from ModuleManifest */
#[AsDecorator(decorates: 'api_platform.openapi.factory')]
final readonly class ModuleOpenApiFactory implements OpenApiFactoryInterface
{
    /** @param array<string, ModuleDefinition> $modules */
    public function __construct(
        private OpenApiFactoryInterface $inner,
        #[Autowire('%app.modules%')]
        private array $modules = [],
    ) {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);
        $responses = [
            '200' => new Response('Module states (id, core, available, active, default, origin: starter or project, kind: platform or optional, requires and usedBy: direct module ids). Project disclosure contains texts by locale, providers as host names and a version for activation. Responses use no-store.'),
            '401' => new Response('Authentication required.'),
            '403' => new Response('Admin profile required.'),
        ];
        $api->getPaths()->addPath('/api/admin/modules', new PathItem(get: new Operation(
            operationId: 'modules_list',
            tags: ['Modules'],
            responses: $responses,
            summary: 'Lists the modules of the starter and of the build-out; requires modules.read.',
        )));
        $schema = [
            'type'                 => 'object',
            'required'             => ['active', 'confirmed'],
            'additionalProperties' => false,
            'properties'           => [
                'active'    => ['type' => 'boolean'],
                'confirmed' => ['type' => 'boolean', 'enum' => [true]],
                'cascade'   => [
                    'type'        => 'boolean',
                    'description' => 'Set true to switch off all active direct and indirect dependants in the same transaction.',
                ],
                'disclosureVersion' => [
                    'type'        => 'string',
                    'description' => 'Echo disclosure.version when activating a project module with a disclosure.',
                ],
                'confirmPrivacy' => [
                    'type'        => 'boolean',
                    'description' => 'Required true when activating comments or a project module with a disclosure, confirms the privacy text.',
                ],
            ],
        ];
        $api->getPaths()->addPath('/api/admin/modules/{id}', new PathItem(put: new Operation(
            operationId: 'modules_update',
            tags: ['Modules'],
            responses: $responses + [
                '404' => new Response('Unknown or unavailable module.'),
                '409' => new Response(
                    description: 'Nothing changed. Prerequisite code: module_core (platform modules cannot be switched), '
                        . 'module_content_model_v4_required (activation requires content model v4), module_<id>_required (activate that module first, e.g. module_blog_required), module_disclosure_required (required privacy text is missing). '
                        . 'module_active_dependants lists the active dependant ids in dependants when switching off without cascade. '
                        . 'Content model is checked before dependencies. Unknown codes must use a generic translated refusal; never display server diagnostics.',
                    content: new \ArrayObject(['application/problem+json' => ['schema' => [
                        'type'       => 'object',
                        'required'   => ['code'],
                        'properties' => [
                            'code' => [
                                'type'    => 'string',
                                'pattern' => '^module_(core|active_dependants|[a-z][a-z0-9_]{0,31}_required)$',
                            ],
                            'dependants' => [
                                'type'        => 'array',
                                'minItems'    => 1,
                                'uniqueItems' => true,
                                'items'       => ['type' => 'string', 'pattern' => '^[a-z][a-z0-9_]{0,31}$'],
                            ],
                        ],
                    ]]]),
                ),
                '422' => new Response('Invalid state, missing confirmation or missing privacy acknowledgement.'),
            ],
            summary: 'Stores an operator choice; requires modules.write. In a session restored by “Stay signed in” the server asks for the password once more.',
            parameters: [new Parameter(name: 'id', in: 'path', required: true, schema: ['type' => 'string'])],
            requestBody: new RequestBody(
                description: 'Every switch requires confirmed: true; activating comments or a project module with a disclosure also requires confirmPrivacy: true.',
                content: new \ArrayObject(['application/json' => ['schema' => $schema]]),
                required: true,
            ),
        )));

        $erasable = array_filter(ModuleRegistry::all(), static fn (StarterModule $module): bool => [] !== $module->erasers);
        $dataParameters = [new Parameter(name: 'id', in: 'path', required: true, schema: ['type' => 'string', 'enum' => array_keys($erasable)])];
        $dataResponses = [
            '401' => new Response('Authentication required.'),
            '403' => new Response('Requires modules.write.'),
            '404' => new Response('Unavailable module or no deletion support.'),
        ];
        $api->getPaths()->addPath('/api/admin/modules/{id}/data', new PathItem(
            get: new Operation(
                operationId: 'module_data_counts',
                tags: ['Modules'],
                responses: ['200' => new Response('Counts by type, total and active flag. No-store.')] + $dataResponses,
                summary: 'Preview retained data while on or off.',
                parameters: $dataParameters,
            ),
            post: new Operation(
                operationId: 'module_data_delete',
                tags: ['Modules'],
                responses: [
                    '200' => new Response('Deleted.'),
                    '202' => new Response('Queued for deletion.'),
                ] + $dataResponses + [
                    '409' => new Response('Module state or selection changed.'),
                    '422' => new Response('Invalid confirmation.'),
                    '429' => new Response('Too many requests.'),
                ],
                summary: 'Permanently erase the selected module data without switching the module.',
                parameters: $dataParameters,
                requestBody: new RequestBody(
                    description: 'Exact localized name, preview total and active flag. Current password required except for Statistics.',
                    content: new \ArrayObject(['application/json' => ['schema' => [
                        'type'                 => 'object',
                        'required'             => ['name', 'total', 'active'],
                        'additionalProperties' => false,
                        'properties'           => [
                            'name'     => ['type' => 'string'],
                            'total'    => ['type' => 'integer'],
                            'active'   => ['type' => 'boolean'],
                            'password' => ['type' => 'string', 'writeOnly' => true],
                        ],
                    ]]]),
                    required: true,
                ),
            ),
        ));

        $read = $write = [];

        foreach (ModuleRegistry::settings() as $id => $module) {
            if (null !== $module->settingsRead) {
                $read[$id] = $module->settingsRead;
            }

            if (null !== $module->settingsWrite) {
                $write[$id] = $module->settingsWrite;
            }
        }

        foreach (ModuleRegistry::all() as $id => $module) {
            if (null !== $module->liveSettingsRead) {
                $read[$id] = $module->liveSettingsRead;
            }
        }
        $parameters = [new Parameter(name: 'id', in: 'path', required: true, schema: ['type' => 'string', 'enum' => array_keys($write)])];
        $settings = [
            '200' => new Response('Only the selected module’s settings. No-store.'),
            '401' => new Response('Authentication required.'),
            '403' => new Response('The corresponding Site settings action is required. Before a write in a session restored by “Stay signed in” the server asks for the password once more.'),
            '404' => new Response('Module unavailable, off or without settings.'),
        ];
        $api->getPaths()->addPath('/api/admin/modules/{id}/settings', new PathItem(
            get: new Operation(
                operationId: 'module_settings_read',
                tags: ['Modules'],
                responses: $settings,
                summary: 'Read one module using its settings or mail account read action. Newsletter returns live blockedReason, recoveryHeld, held and hasPublicList, plus releaseSince and releaseReason after an explicit recovery decision.',
                parameters: [new Parameter(name: 'id', in: 'path', required: true, schema: ['type' => 'string', 'enum' => array_keys($read)])],
                extensionProperties: ['x-module-actions' => $read]
            ),
            put: new Operation(
                operationId: 'module_settings_replace',
                tags: ['Modules'],
                responses: $settings + [
                    '422' => new Response('Unknown field (invalid_request) or validation with field and code violations.'),
                ],
                summary: 'Replace one module using its content, identity or security write action.',
                parameters: $parameters,
                requestBody: new RequestBody(
                    description: 'Supply all fields for one module. Contact: confirmation, notifyOperator, retentionDays. Comments: defaultOpen, customersOnly, notifyOperator. Blog: view. Customers: registration, accountHeaderLink. Statistics: retentionDays, respectPrivacySignals and confirmPrivacySignals when disabling signal checks.',
                    content: new \ArrayObject(['application/json' => ['schema' => ['type' => 'object']]]),
                    required: true
                ),
                extensionProperties: ['x-module-actions' => $write]
            ),
        ));

        foreach ($this->modules as $id => $module) {
            $name = ProjectNamespace::nameOf($id);

            if (null === $name || !isset($module['settings'])) {
                continue;
            }
            $responses = [
                '200' => new Response('Current settings.'),
                '401' => new Response('Authentication required.'),
                '403' => new Response('Permission or password confirmation required.'),
                '404' => new Response('Module off.'),
            ];
            $properties = [];

            foreach ($module['settings'] as $key => $rule) {
                $properties[$key] = match ($rule[0]) {
                    'bool'  => ['type' => 'boolean'],
                    'int'   => ['type' => 'integer', 'minimum' => $rule[2], 'maximum' => $rule[3]],
                    default => ['type' => 'string', 'enum' => $rule[2]],
                };
            }
            $schema = ['type' => 'object', 'additionalProperties' => false, 'required' => array_keys($properties), 'properties' => $properties];
            $api->getPaths()->addPath("/api/admin/project/$name/settings", new PathItem(
                get: new Operation(operationId: $id . '_settings_read', responses: $responses, summary: "Read settings with project.$name.read."),
                put: new Operation(
                    operationId: $id . '_settings_write',
                    responses: $responses + ['422' => new Response('Invalid settings.')],
                    summary: "Replace settings with project.$name.write. In a session restored by “Stay signed in” the server asks for the password once more.",
                    requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => $schema]]), required: true)
                ),
            ));

            if (isset($module['public_route'])) {
                $api->getPaths()->addPath("/api/project/$name", new PathItem(get: new Operation(
                    operationId: $id . '_availability',
                    responses: ['200' => new Response('Stored availability as a single boolean named available.'), '404' => new Response('Module off.')],
                    summary: 'Read availability without contacting the service.',
                )));
            }
        }

        return $api;
    }
}
