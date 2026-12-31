<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Put;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Application\LegalContentRefused;
use App\Core\Site\Application\LegalVersionConflict;
use App\Core\Site\Application\UnknownLegalDocument;
use App\Core\Site\Application\WriteLegalDocuments;
use App\Core\Site\Presentation\Api\Resource\LegalRevisionView;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * The writes of the legal documents for the admin (SR-07): `POST .../drafts`, `PUT /revisions/{id}` and
 * `POST /revisions/{id}/publish`. The right was checked before; origin and media type by SameOriginMutationListener.
 * The body is read first (over 1.6 MiB, enough for a body of 256 KiB in the worst JSON escaping, is 413, anything but exactly the documented members is 422); a lost race is
 * 409 with the current version, a refused text 422 with field and code only, never the text.
 *
 * @implements ProcessorInterface<mixed, LegalRevisionView>
 */
final readonly class LegalAdminProcessor implements ProcessorInterface
{
    private const int MAX_BYTES = 1700000;

    public function __construct(private WriteLegalDocuments $documents, private Security $security)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): LegalRevisionView
    {
        $body = OperatorAdminState::body($context, self::MAX_BYTES);

        try {
            $revision = match (true) {
                isset($uriVariables['kind']) => $this->create((string) $uriVariables['kind'], (string) ($uriVariables['locale'] ?? ''), $body),
                $operation instanceof Put    => $this->revise((string) ($uriVariables['id'] ?? ''), $body),
                default                      => $this->publish((string) ($uriVariables['id'] ?? ''), $body),
            };
        } catch (UnknownLegalDocument) {
            throw new NotFoundHttpException();
        } catch (LegalContentRefused $refused) {
            throw new Rejected(Rejection::Validation, previous: $refused, violations: $refused->violations);
        } catch (LegalVersionConflict $conflict) {
            throw new Rejected(Rejection::VersionConflict, previous: $conflict, members: ['currentVersion' => $conflict->currentVersion, 'liveRevision' => $conflict->liveRevision]);
        }

        return new LegalRevisionView(...$revision);
    }

    /**
     * @param array<array-key, mixed> $body
     *
     * @return array<string, mixed>
     */
    private function create(string $kind, string $locale, array $body): array
    {
        // `baseRevision` is optional: the live revision the editor started from (0: none); without it the draft is based on the live one
        $based = \array_key_exists('baseRevision', $body);
        [$title, $text] = $this->content($body, $based ? ['title', 'body', 'baseRevision'] : ['title', 'body']);
        $base = null;

        if ($based) {
            $base = \is_int($body['baseRevision']) && $body['baseRevision'] >= 0 ? $body['baseRevision'] : throw new Rejected(Rejection::Validation, violations: [['field' => 'baseRevision', 'code' => 'invalid']]);
        }
        $author = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();

        return $this->documents->create($kind, $locale, $title, $text, $author, $base);
    }

    /**
     * @param array<array-key, mixed> $body
     *
     * @return array<string, mixed>
     */
    private function revise(string $id, array $body): array
    {
        [$title, $text] = $this->content($body, ['title', 'body', 'expectedVersion']);

        return $this->documents->revise($id, $this->version($body), $title, $text);
    }

    /**
     * @param array<array-key, mixed> $body
     *
     * @return array<string, mixed>
     */
    private function publish(string $id, array $body): array
    {
        $this->members($body, ['expectedVersion']);

        return $this->documents->publish($id, $this->version($body));
    }

    /**
     * @param array<array-key, mixed> $body
     * @param list<string>            $members
     *
     * @return array{string, string}
     */
    private function content(array $body, array $members): array
    {
        $this->members($body, $members);

        return \is_string($body['title']) && \is_string($body['body']) ? [$body['title'], $body['body']] : throw new Rejected(Rejection::Validation, violations: [['field' => \is_string($body['title']) ? 'body' : 'title', 'code' => 'invalid']]);
    }

    /**
     * @param array<array-key, mixed> $body
     * @param list<string>            $members
     */
    private function members(array $body, array $members): void
    {
        if ([] !== array_diff(array_keys($body), $members) || [] !== array_diff($members, array_keys($body))) {
            throw new Rejected(Rejection::InvalidRequest);
        }
    }

    /** @param array<array-key, mixed> $body */
    private function version(array $body): int
    {
        $version = $body['expectedVersion'] ?? null;

        return \is_int($version) && $version >= 1 ? $version : throw new Rejected(Rejection::Validation, violations: [['field' => 'expectedVersion', 'code' => 'invalid']]);
    }
}
