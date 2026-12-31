<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Blog\Application\ChangeLanguageState;
use App\Core\Blog\Application\ReadLanguageStates;
use App\Core\Blog\Presentation\Api\Resource\ContentLanguages;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** The language strip's two operations (R-32-51): read the states of a page, change one. Authorisation: the route action, then the action the transition needs inside the service.
 * @implements ProviderInterface<ContentLanguages>
 * @implements ProcessorInterface<mixed, ContentLanguages> */
final readonly class ContentLanguageState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private \App\Core\Site\Application\PageContentLifecycle $pages, private ReadLanguageStates $read, private ChangeLanguageState $change)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContentLanguages
    {
        return $this->view((string) ($uriVariables['id'] ?? ''));
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ContentLanguages
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $raw = $request->getContent();

        if (\strlen($raw) > 32768) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 6, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }
        $to = \is_array($body) ? ($body['to'] ?? null) : null;
        $at = $body['publishAt'] ?? null;
        $version = $body['version'] ?? null;

        if (!\is_array($body) || !str_starts_with(ltrim($raw), '{') || [] !== array_diff(array_keys($body), ['to', 'publishAt', 'version', 'releaseMedia', 'listingId']) || !\is_string($to) || (null !== $at && !\is_string($at)) || (null !== $version && !\is_int($version))) {
            throw new BadRequestHttpException();
        }
        $id = (string) ($uriVariables['id'] ?? '');

        if (array_key_exists('releaseMedia', $body) && null === $body['releaseMedia']) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'releaseMedia', 'code' => 'invalid']]);
        }
        $this->change->change($id, (string) ($uriVariables['locale'] ?? ''), $to, $at, $version, $body['releaseMedia'] ?? null, \App\Core\Blog\Application\WriteBlog::listing($body));

        $languages = $this->read->forContent($id);

        if ('published' === $to) {
            $paths = $this->pages->postPaths($id);

            foreach ($languages as $index => $language) {
                if (isset($paths[$language['locale']])) {
                    $languages[$index]['publicPath'] = $paths[$language['locale']];
                }
            }
        }

        return new ContentLanguages($languages);
    }

    private function view(string $id): ContentLanguages
    {
        return new ContentLanguages($this->read->forContent($id));
    }
}
