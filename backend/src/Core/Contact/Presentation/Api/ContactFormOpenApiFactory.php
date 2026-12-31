<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Contact\Application\ContactFormExtensionInterface;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/** Lists the fields of the registered form extensions under `extra` of the ContactRequest schema (R-31-04), so the exported contract names what the active form accepts. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class ContactFormOpenApiFactory implements OpenApiFactoryInterface
{
    /** @param iterable<ContactFormExtensionInterface> $extensions */
    public function __construct(
        #[AutowireDecorated]
        private OpenApiFactoryInterface $decorated,
        #[AutowireIterator('app.contact_form_extension')]
        private iterable $extensions,
    ) {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $openApi = ($this->decorated)($context);
        $schema = $openApi->getComponents()->getSchemas()['ContactRequest'] ?? null;

        if (!$schema instanceof \ArrayObject || !\is_array($schema['properties'] ?? null)) {
            return $openApi;
        }
        $fields = [];

        foreach ($this->extensions as $extension) {
            foreach ($extension->fields() as $name => $field) {
                $fields[$name] = $field;
            }
        }
        $properties = $schema['properties'];
        $properties['extra'] = ['type' => 'object', 'description' => 'Fields of the registered form extensions; undeclared keys are dropped.', 'additionalProperties' => false, 'properties' => new \ArrayObject($fields)];
        $schema['properties'] = $properties;

        return $openApi;
    }
}
